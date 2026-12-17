'use strict';

import mqtt, { MqttClient } from 'mqtt';
import { Access, DeviceInfo, GroupInfo, Zigbee2MqttApp, mapBridgeDevice, mapBridgeGroup } from './lib';
import { objectUtils } from './lib/utils';
import {
  BridgeStateTrigger,
  ActionDeviceTrigger,
  OnOffEndpointDeviceTrigger,
  ZoneOccupancyDeviceTrigger,
  ZoneOccupiedCondition,
  EffectAction,
  OnOffEndpointAction,
  DimEndpointAction,
} from './lib/flow';

const DEFAULT_TOPIC = 'zigbee2mqtt';

const SETTING_SERVER = 'server';
const SETTING_TOPIC = 'topic';
const SETTING_USERNAME = 'username';
const SETTING_PASSWORD = 'password';

const MAX_LISTENERS = 200;

class App extends Zigbee2MqttApp {
  private mqttClient?: MqttClient;
  private baseTopic = DEFAULT_TOPIC;

  private bridgeDevices: DeviceInfo[] = [];
  private bridgeGroups: GroupInfo[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private deviceListeners = new Map<string, { handler: (topic: string, payload: any) => void; topics: string[] }>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private getAppSetting = (key: string): any => this.homey.settings.get(key);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private setAppSetting = (key: string, value: any): void => this.homey.settings.set(key, value);

  /** onInit is called when the app is initialized. */
  async onInit() {
    // Register all flow entities with the registry
    this.registry.trigger(BridgeStateTrigger);
    this.registry.deviceTrigger(ActionDeviceTrigger);
    this.registry.deviceTrigger(OnOffEndpointDeviceTrigger);
    this.registry.deviceTrigger(ZoneOccupancyDeviceTrigger);
    this.registry.condition(ZoneOccupiedCondition);
    this.registry.action(EffectAction);
    this.registry.action(OnOffEndpointAction);
    this.registry.action(DimEndpointAction);

    this.homey.app.addListener('bridge-state-changed', (state) => {
      this.registry.findTrigger(BridgeStateTrigger)?.trigger({ state });
    });

    if (this.getAppSetting(SETTING_TOPIC) === null) {
      this.setAppSetting('topic', DEFAULT_TOPIC);
    }

    if (this.getAppSetting(SETTING_SERVER)) {
      try {
        await this.connect();
      } catch {
        this.log('Connection during onInit failed');
      }
    }
  }

  /** Connect to the MQTT broker with the current settings */
  async connect() {
    const server = this.homey.settings.get('server');
    this.log(`Try to connect to ${server}`);

    try {
      this.mqttClient = await mqtt.connectAsync(server, {
        username: this.getAppSetting(SETTING_USERNAME),
        password: this.getAppSetting(SETTING_PASSWORD),
      });
      this.baseTopic = this.getAppSetting(SETTING_TOPIC);

      this.mqttClient
        .setMaxListeners(MAX_LISTENERS)
        .subscribe(`${this.baseTopic}/bridge/devices`)
        .subscribe(`${this.baseTopic}/bridge/groups`)
        .subscribe(`${this.baseTopic}/bridge/state`)
        .on('message', (topic, payload) => {
          const raw = payload.toString();
          if (!raw) return;
          this.handleMessage(topic, JSON.parse(raw));
        });
    } catch {
      this.mqttClient = undefined;
      throw new Error(`Not able to connect to ${server}`);
    }

    this.log(`Connected to ${server}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private handleMessage(topic: string, payload: any) {
    switch (topic) {
      case `${this.baseTopic}/bridge/devices`:
        this.bridgeDevices = payload
          // ignore coordinator and disabled devices
          .filter((d: { type: string; disabled: boolean }) => d.type !== 'Coordinator' && !d.disabled)
          .map(mapBridgeDevice);

        this.homey.app.emit('devices-changed');
        this.log(`${this.bridgeDevices.length} devices loaded.`);
        break;
      case `${this.baseTopic}/bridge/groups`:
        this.bridgeGroups = payload.map(mapBridgeGroup);
        this.homey.app.emit('groups-changed');
        this.log(`${this.bridgeGroups.length} groups loaded.`);
        break;
      case `${this.baseTopic}/bridge/state`:
        this.homey.app.emit('bridge-state-changed', payload.state);
        this.log(`Bridge state changed to ${payload.state}`);
        break;
    }
  }

  /** Adds a listener for device messages from Zigbee2MQTT */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async setDeviceListener(id: string, callback: (payload: any) => void) {
    if (!this.mqttClient || this.mqttClient.disconnected) {
      throw new Error('Not connected to MQTT server');
    }

    // Clean up existing listener for this id if present
    await this.removeDeviceListener(id);

    const deviceTopic = `${this.baseTopic}/${id}`;
    const topics = [deviceTopic, `${deviceTopic}/availability`];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = (topic: string, payload: any) => {
      const raw = payload.toString();
      if (!raw) return; // Z2M publishes empty payloads to clear retained messages on rename

      switch (topic) {
        case deviceTopic:
          callback(objectUtils.flatten(JSON.parse(raw)));
          break;
        case `${deviceTopic}/availability`: {
          const availability = JSON.parse(raw);
          this.log(`${deviceTopic}/availability`, { availability: availability.state });
          callback({ availability: availability.state });
          break;
        }
      }
    };

    this.deviceListeners.set(id, { handler, topics });
    this.mqttClient.on('message', handler);

    for (const t of topics) {
      await this.mqttClient.subscribeAsync(t);
    }

    // try to get the current device state immediately
    // but we should only consider properties which are actually getable
    // for now only take first getable property, because otherwise multiple messages will be received
    const getableProp = this.getBridgeDevice(id)?.store.exposes.find((e) => (e.access & Access.Get) === Access.Get);
    const getable = getableProp && { [getableProp?.property ?? '']: '' };

    if (getable) {
      await this.mqttClient.publishAsync(`${deviceTopic}/get`, JSON.stringify(objectUtils.unflatten(getable)));
    }
    this.log(`Subscribed to ${deviceTopic}`);
  }

  /** Removes a previously registered device listener and unsubscribes from its MQTT topics */
  async removeDeviceListener(id: string): Promise<void> {
    const entry = this.deviceListeners.get(id);
    if (!entry || !this.mqttClient) return;

    this.mqttClient.removeListener('message', entry.handler);

    if (!this.mqttClient.disconnected) {
      for (const t of entry.topics) {
        await this.mqttClient.unsubscribeAsync(t);
      }
    }

    this.deviceListeners.delete(id);
    this.log(`Unsubscribed from ${this.baseTopic}/${id}`);
  }

  /** Publish the properties for a certain device to Zigbee2MQTT. */
  async setDeviceProperties(id: string, properties: Record<string, unknown>): Promise<void> {
    if (!this.mqttClient || this.mqttClient.disconnected) {
      throw new Error('Not connected to MQTT server');
    }

    this.log(`${this.baseTopic}/${id}/set`, JSON.stringify(properties));

    await this.mqttClient.publishAsync(`${this.baseTopic}/${id}/set`, JSON.stringify(objectUtils.unflatten(properties)));
  }

  /** Get a single device by ieee_address or friendly_name */
  getBridgeDevice(deviceId: string): DeviceInfo | undefined {
    return this.bridgeDevices.find((d) => d.data.id === deviceId || d.settings.friendly_name === deviceId);
  }

  /** Get all available devices */
  getBridgeDevices(): DeviceInfo[] {
    return this.bridgeDevices;
  }

  /** Get a single group by numeric id or friendly_name */
  getBridgeGroup(groupId: string): GroupInfo | undefined {
    return this.bridgeGroups.find((g) => g.data.id === groupId || g.settings.friendly_name === groupId);
  }

  /** Get all available groups */
  getBridgeGroups(): GroupInfo[] {
    return this.bridgeGroups;
  }
}

module.exports = App;
