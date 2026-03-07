'use strict';

import { DeviceInfo, Zigbee2MqttGroup } from '../../lib';
import type { Capability } from '../../lib/model';
import { OnOffEndpointDeviceTrigger } from '../../lib/flow';

class Group extends Zigbee2MqttGroup {
  async onInit() {
    await this.setUnavailable('initializing', 'Initializing');

    if (this.app.getBridgeGroup(this.getData().id)) {
      try {
        await this.initializeGroup();
        await this.setAvailable();
        this.log(`${this.getName()} has been initialized`);
        return;
      } catch (e) {
        this.error(e);
      }
    }

    // Retry initialization when bridge data arrives and this group is stuck initializing
    const retryInit = async () => {
      const availability = this.getAvailability();
      if (availability.state || availability.reason !== 'initializing') return;
      try {
        await this.initializeGroup();
        await this.setAvailable();
        this.homey.app.removeListener('groups-changed', retryInit);
        this.homey.app.removeListener('devices-changed', retryInit);
      } catch {
        // still not ready
      }
    };
    this.homey.app.on('groups-changed', retryInit);
    this.homey.app.on('devices-changed', retryInit);
  }

  private async initializeGroup() {
    const groupInfo = this.app.getBridgeGroup(this.getData().id);

    if (!groupInfo) {
      throw new Error(`Group ${this.getData().id} not found`);
    }

    const {
      settings: { device_class: defaultDeviceClass, ...settings },
      store,
    } = groupInfo;

    await this.setSettings({ ...settings });
    await this.setStore({ ...store });

    // Infer capabilities from member devices
    const exposes = this.inferExposesFromMembers(store.members);
    await this.setStoreValue('exposes', exposes);
    await this.setStoreValue('options', []);

    // Update members setting with friendly names where available
    const memberNames = store.members
      .map((m) => {
        const device = this.app.getBridgeDevice(m.ieee_address);
        return device?.settings.friendly_name ?? m.ieee_address;
      })
      .join(', ');
    await this.setSettings({ members: memberNames });

    await this.applyCapabilities(this.getSetting('device_class') ?? defaultDeviceClass ?? 'light', exposes, []);
  }

  private inferExposesFromMembers(members: { ieee_address: string; endpoint: number }[]): DeviceInfo['store']['exposes'] {
    const allExposes = members
      .map((m) => this.app.getBridgeDevice(m.ieee_address))
      .filter(Boolean)
      .flatMap((d) => d!.store.exposes);

    // Deduplicate by lookup_property, keeping first occurrence
    return [...new Map(allExposes.map((e) => [e.lookup_property, e])).values()];
  }

  async onBridgeRenamed(oldName: string) {
    await super.onBridgeRenamed(oldName);
    await this.initializeGroup();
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
          this.log('Group offline: Ignore');
          break;
        case 'power-off':
          this.log('Group offline: Power Off');
          if (this.hasCapability('onoff')) {
            this.setCapabilityValue('onoff', false);
          }
          break;
        default:
          this.log('Group offline: Set Unavailable');
          this.setUnavailable('device-offline', 'Group is offline');
          break;
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  protected onCapabilityUpdated(cap: Capability, value: any): void {
    if (cap.capability.startsWith('onoff.')) {
      this.app.registry
        .findDeviceTrigger(OnOffEndpointDeviceTrigger)
        ?.trigger(this as unknown as import('../../lib').Zigbee2MqttDevice, { endpoint: cap.subCapability ?? '', value });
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

module.exports = Group;
