'use strict';

import { FlowActionEntity, action } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { stringUtils } from '../../utils';

type Args = { device: Zigbee2MqttDevice; effect: { value: string } };

@action('effect')
export class EffectAction extends FlowActionEntity<Zigbee2MqttApp, Args> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('effect', async (query, args) =>
      (args.device as Zigbee2MqttDevice)
        .getStore()
        .exposes?.find((f) => f.property === 'effect' && f.type === 'enum')
        ?.values?.filter((x: string) => x.toLowerCase().startsWith(query.toLowerCase()))
        .map((value: string) => ({ name: stringUtils.toHuman(value), description: value, value })) ?? [],
    );
  }

  async onRun(args: Args): Promise<void> {
    const device = args.device;
    if (device) {
      await this.app.setDeviceProperties(device.deviceId, { effect: args.effect.value });
    }
  }
}
