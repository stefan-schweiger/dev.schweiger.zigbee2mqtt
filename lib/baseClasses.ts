/* eslint-disable @typescript-eslint/no-explicit-any */
'use strict';

import { App, Device, Driver } from '@basmilius/homey-common';
import { Capability, DeviceClass, DeviceInfo, findCapabilities, GroupInfo } from './model';
import { ColorHSV } from './color';
import { stringUtils } from './utils';

export abstract class Zigbee2MqttApp extends App<Zigbee2MqttApp> {
  abstract connect(): Promise<void>;
  abstract getBridgeDevice(deviceId: string): DeviceInfo | undefined;
  abstract getBridgeDevices(): DeviceInfo[];
  abstract getBridgeGroup(groupId: string): GroupInfo | undefined;
  abstract getBridgeGroups(): GroupInfo[];
  abstract setDeviceListener(id: string, callback: (payload: Record<string, any>) => void): Promise<void>;
  abstract setDeviceProperties(id: string, properties: Record<string, any>): Promise<void>;
  abstract removeDeviceListener(id: string): Promise<void>;
}

export abstract class Zigbee2MqttDeviceDriver extends Driver<Zigbee2MqttApp> {}
export abstract class Zigbee2MqttGroupDriver extends Driver<Zigbee2MqttApp> {}

// ── Shared base for both devices and groups ──

export type UnavailabilityReason = 'initializing' | 'device-offline' | 'device-not-found' | 'group-not-found' | 'bridge-offline' | 'other';

type InfoShape = {
  data: { id: string };
  store: Record<string, any>;
  settings: { friendly_name: string };
};

export abstract class Zigbee2MqttBaseDevice<D extends Driver<Zigbee2MqttApp>, I extends InfoShape> extends Device<Zigbee2MqttApp, D> {
  #unavailabilityReason: UnavailabilityReason | undefined;

  get deviceId(): string {
    return this.getSetting('friendly_name') || this.getData().id;
  }

  getData(): I['data'] {
    return super.getData() as I['data'];
  }
  getStore(): I['store'] {
    return super.getStore();
  }
  getSetting(key: (string & keyof I['settings']) | 'availability-handling') {
    return super.getSetting(key as string);
  }

  async setStore(store: Partial<I['store']>) {
    for (const [k, v] of Object.entries(store)) {
      await this.setStoreValue(k, v);
    }
  }

  getAvailability(): { state: true } | { state: false; reason?: UnavailabilityReason } {
    if (this.#unavailabilityReason) return { state: false, reason: this.#unavailabilityReason };
    return super.getAvailable() ? { state: true } : { state: false, reason: 'other' };
  }

  async setAvailable(): Promise<void> {
    await super.setAvailable();
    this.#unavailabilityReason = undefined;
  }

  async setUnavailable(reason: UnavailabilityReason, message?: string | null | undefined): Promise<void> {
    await super.setUnavailable(message);
    this.#unavailabilityReason = reason;
  }

  async onBridgeRenamed(oldName: string): Promise<void> {
    this.log(`Renamed from "${oldName}", re-initializing MQTT listener`);
    await this.app.removeDeviceListener(oldName);
  }

  protected onMqttAvailability(_value: string): void {}

  protected onTriggerCapability(
    _cap: Capability,
    _payload: Record<string, any>,
    _options: { min?: number; max?: number; property: string },
  ): void {}

  protected onCapabilityUpdated(_cap: Capability, _value: any): void {}

  /** Called with every state message, for capabilities which depend on the state instead of the exposes */
  protected onMqttState(_payload: Record<string, any>): void {}

  /** Capabilities which are added and removed by the device itself and must survive applying the exposes */
  protected isSelfManagedCapability(_capability: string, _exposes: DeviceInfo['store']['exposes']): boolean {
    return false;
  }

  protected async applyCapabilities(
    deviceClass: DeviceClass,
    exposes: DeviceInfo['store']['exposes'],
    deviceOptions: { property: string }[],
  ) {
    // An unsupported or still-interviewing device is published without a definition, which
    // flattens to empty exposes. Rebuilding from that would strip every capability, so bail
    // out before touching anything and let the caller retry once real data arrives.
    if (exposes.length === 0) {
      throw new Error('No exposes available, device is unsupported or still being interviewed');
    }

    this.setClass(deviceClass);
    const capabilities = findCapabilities(exposes);

    for (const cap of capabilities) {
      await this.addCapability(cap.capability);
      const options: Record<string, any> = {};

      if (cap.subCapability) {
        options.title = stringUtils.toHuman(cap.subCapability);
      }
      if (deviceOptions.some((o) => o.property === 'transition')) {
        options.duration = true;
      }
      if (cap.capability.startsWith('measure_') && cap.unit) {
        options.units = { en: cap.unit };
      }

      await this.setCapabilityOptions(cap.capability, options);

      this.registerCapabilityListener(cap.capability, async (v, opts) => {
        const listenerOpts = {
          ...opts,
          hue: this.getCapabilityValue('light_hue'),
          saturation: this.getCapabilityValue('light_saturation'),
          dim: this.getCapabilityValue('dim'),
          min: cap.min,
          max: cap.max,
          property: cap.property,
        };

        if (cap.set) {
          await this.app.setDeviceProperties(this.deviceId, cap.set(v, listenerOpts));
        }
      });
    }

    if (capabilities.map((c) => c.capability).includes('light_hue')) {
      this.registerMultipleCapabilityListener(
        ['light_hue', 'light_saturation', 'light_mode'],
        async (v, _opts) => {
          const hueCap = capabilities.find((c) => c.capability === 'light_hue');
          const saturationCap = capabilities.find((c) => c.capability === 'light_saturation');

          if (v['light_mode'] === 'temperature') return;

          const hue = v['light_hue'] ?? this.getCapabilityValue('light_hue');
          const saturation = v['light_saturation'] ?? this.getCapabilityValue('light_saturation');
          const dim = this.getCapabilityValue('dim');

          const payload = {
            color:
              hueCap?.property === 'color.x' || saturationCap?.property === 'color.y'
                ? new ColorHSV(hue, saturation, dim).toRGB().toObject()
                : { hue: hue * 360, saturation: saturation * 100 },
          };

          await this.app.setDeviceProperties(this.deviceId, payload);
        },
        500,
      );
    }

    for (const cap of this.getCapabilities()) {
      if (!capabilities.some((c) => c.capability === cap) && cap !== 'button.repair' && !this.isSelfManagedCapability(cap, exposes)) {
        await this.removeCapability(cap);
      }
    }

    await this.app.setDeviceListener(this.deviceId, (payload) => {
      for (const property of Object.keys(payload)) {
        if (property === 'availability') {
          this.onMqttAvailability(payload[property]);
          continue;
        }

        const caps = capabilities.filter((c) => c.property === property);

        for (const cap of caps) {
          const options = { min: cap.min, max: cap.max, property };

          if (cap?.capability.startsWith('trigger')) {
            this.onTriggerCapability(cap, payload, options);
          } else {
            const capValue = cap.get(payload, options);
            if (capValue != null) {
              this.setCapabilityValue(cap.capability, capValue);
            }
            this.onCapabilityUpdated(cap, capValue);
          }
        }
      }

      this.onMqttState(payload);
    });
  }
}

// ── Device-specific base ──

export abstract class Zigbee2MqttDevice extends Zigbee2MqttBaseDevice<Zigbee2MqttDeviceDriver, DeviceInfo> {}

// ── Group-specific base ──

export abstract class Zigbee2MqttGroup extends Zigbee2MqttBaseDevice<Zigbee2MqttGroupDriver, GroupInfo> {}
