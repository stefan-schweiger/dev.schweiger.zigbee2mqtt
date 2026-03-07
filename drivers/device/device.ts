'use strict';

import { Zigbee2MqttDevice } from '../../lib';
import type { Capability } from '../../lib/model';
import { ActionDeviceTrigger, OnOffEndpointDeviceTrigger } from '../../lib/flow';

class Device extends Zigbee2MqttDevice {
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
      if (availability.state || availability.reason !== 'initializing') return;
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

    await this.setSettings({ ...settings });
    await this.setStore({ ...store });

    await this.applyCapabilities(this.getSetting('device_class') ?? defaultDeviceClass ?? 'other', store.exposes, store.options);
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  protected onTriggerCapability(
    cap: Capability,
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async onSettings({ newSettings, changedKeys }: { newSettings: any; changedKeys: string[] }): Promise<string | void> {
    if (changedKeys.includes('device_class')) {
      const store = this.getStore();
      await this.applyCapabilities(newSettings.device_class, store.exposes, store.options);
    }
  }
}

module.exports = Device;
