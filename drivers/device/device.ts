'use strict';

import { DeviceInfo, Zigbee2MqttDevice } from '../../lib';
import type { Capability } from '../../lib/model';
import { ActionDeviceTrigger, OnOffEndpointDeviceTrigger, ZoneOccupancyDeviceTrigger } from '../../lib/flow';
import { defaultZoneName, findZoneSlot, findZoneSlots, getZoneName, parseZoneConfig, zoneCapabilities } from '../../lib/zones';

class Device extends Zigbee2MqttDevice {
  // Adding capabilities is async, so state messages are handled one after the other
  #zoneSync: Promise<void> = Promise.resolve();

  async onInit() {
    await this.setUnavailable('initializing', 'Initializing');

    if (this.app.getBridgeDevice(this.getData().id)) {
      try {
        this.registerCapabilityListener('button.repair', async () => {
          await this.initializeDevice();
          await this.setAvailable();
        });

        await this.initializeDevice();
        await this.setAvailable();
        this.log(`${this.getName()} has been initialized`);
        return;
      } catch (e) {
        this.error(e);
        await this.setUnavailable('other', e instanceof Error ? e.message : 'Could not initialize device');
      }
    }

    // Retry initialization when bridge data arrives and this device is stuck initializing
    const retryInit = async () => {
      const availability = this.getAvailability();
      if (availability.state || (availability.reason !== 'initializing' && availability.reason !== 'other')) return;
      try {
        await this.initializeDevice();
        await this.setAvailable();
        this.homey.app.removeListener('devices-changed', retryInit);
        this.log(`${this.getName()} has been initialized`);
      } catch {
        // still not ready
      }
    };
    this.homey.app.on('devices-changed', retryInit);
  }

  private async initializeDevice() {
    const deviceInfo = this.app.getBridgeDevice(this.getData().id);

    if (!deviceInfo) {
      throw new Error(`Device ${this.getData().id} not found`);
    }

    const {
      settings: { device_class: defaultDeviceClass, ...settings },
      store,
    } = deviceInfo;

    if (store.exposes.length === 0) {
      throw new Error(`Device ${this.getData().id} has no exposes yet`);
    }

    // Options come from the Zigbee2MQTT definition, which is missing on a partial publish.
    // Keep the last known good set so a bad read does not silently drop transition support.
    const options = store.options.length ? store.options : (this.getStore().options ?? []);

    await this.setSettings({ ...settings });
    await this.setStore({ ...store, options });

    await this.applyCapabilities(this.getSetting('device_class') ?? defaultDeviceClass ?? 'other', store.exposes, options);
  }

  async onBridgeRenamed(oldName: string) {
    await super.onBridgeRenamed(oldName);
    await this.initializeDevice();
  }

  // ── Hook overrides ──

  protected onMqttAvailability(value: string): void {
    if (value === 'online') {
      const availability = this.getAvailability();
      if (!availability.state && availability.reason === 'device-offline') {
        this.setAvailable();
      }
    } else if (value === 'offline') {
      switch (this.getSetting('availability-handling')) {
        case 'ignore':
          this.log('Device offline: Ignore');
          break;
        case 'power-off':
          this.log('Device offline: Power Off');
          if (this.hasCapability('onoff')) {
            this.setCapabilityValue('onoff', false);
          }
          break;
        default:
          this.log('Device offline: Set Unavailable');
          this.setUnavailable('device-offline', 'Device is offline');
          break;
      }
    }
  }

  protected onTriggerCapability(
    cap: Capability,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    payload: Record<string, any>,
    options: { min?: number; max?: number; property: string },
  ): void {
    this.app.registry.findDeviceTrigger(ActionDeviceTrigger)?.trigger(this, { value: cap.get(payload, options) });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  protected onCapabilityUpdated(cap: Capability, value: any): void {
    if (cap.capability.startsWith('onoff.')) {
      this.app.registry.findDeviceTrigger(OnOffEndpointDeviceTrigger)?.trigger(this, { endpoint: cap.subCapability ?? '', value });
    }
  }

  // ── Presence zones ──

  protected isSelfManagedCapability(capability: string, exposes: DeviceInfo['store']['exposes']): boolean {
    const slot = findZoneSlot(capability);
    return !!slot && findZoneSlots(exposes).includes(slot);
  }

  protected onMqttState(payload: Record<string, unknown>): void {
    const slots = findZoneSlots(this.getStore().exposes ?? []).filter((slot) => `${slot}_config` in payload);
    if (slots.length === 0) return;

    this.#zoneSync = this.#zoneSync.then(async () => {
      for (const slot of slots) {
        try {
          await this.syncZone(slot, payload);
        } catch (e) {
          this.error(`Could not update ${slot}`, e);
        }
      }
    });
  }

  /** Adds, renames or removes the capabilities of a zone to match its configuration and updates their values */
  private async syncZone(slot: string, payload: Record<string, unknown>): Promise<void> {
    const config = parseZoneConfig(payload[`${slot}_config`]);
    if (!config) return;

    const { occupancy, people } = zoneCapabilities(slot);

    if (!config.active) {
      for (const capability of [occupancy, people]) {
        if (this.hasCapability(capability)) await this.removeCapability(capability);
      }
      return;
    }

    // Homey drops the options of removed capabilities but still returns them here, so ignore them for new zones
    const currentName = this.hasCapability(occupancy) ? getZoneName(this, slot) : undefined;

    for (const capability of [occupancy, people]) {
      if (!this.hasCapability(capability)) await this.addCapability(capability);
    }

    // A zone is temporarily without a name while it is being saved, so only use the default if there was no name before
    const name = config.name ?? currentName ?? defaultZoneName(slot);

    // Changing options is expensive, and the state is published several times per second while positions are tracked
    if (name !== currentName) {
      await this.setCapabilityOptions(occupancy, {
        title: name,
        // Homey also names its "occupied for 5 minutes" flow cards after these
        insightsTitleTrue: `${name} occupied`,
        insightsTitleFalse: `${name} empty`,
      });
      await this.setCapabilityOptions(people, { title: `${name} People` });
    }

    // Values are null while they are unknown
    const occupied = payload[`${slot}_occupancy`];
    const previouslyOccupied = this.getCapabilityValue(occupancy);
    if (typeof occupied === 'boolean' && occupied !== previouslyOccupied) {
      await this.setCapabilityValue(occupancy, occupied);
      if (typeof previouslyOccupied === 'boolean') {
        this.app.registry.findDeviceTrigger(ZoneOccupancyDeviceTrigger)?.trigger(this, { zone: slot, occupied });
      }
    }

    const count = payload[`${slot}_count`];
    if (typeof count === 'number' && count !== this.getCapabilityValue(people)) {
      await this.setCapabilityValue(people, count);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async onSettings({ newSettings, changedKeys }: { newSettings: any; changedKeys: string[] }): Promise<string | void> {
    if (changedKeys.includes('device_class')) {
      const store = this.getStore();
      await this.applyCapabilities(newSettings.device_class, store.exposes, store.options);
    }
  }
}

module.exports = Device;
