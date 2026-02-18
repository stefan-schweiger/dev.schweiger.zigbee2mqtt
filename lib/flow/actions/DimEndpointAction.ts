'use strict';

import { FlowActionEntity, action } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { stringUtils } from '../../utils';

type Args = { device: Zigbee2MqttDevice; endpoint: { value: string }; val: number };

@action('dim.endpoint')
export class DimEndpointAction extends FlowActionEntity<Zigbee2MqttApp, Args> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('endpoint', async (_query, args) => {
      const device = args.device as Zigbee2MqttDevice;
      return (
        device
          .getCapabilities()
          .filter((c) => c.startsWith('dim.'))
          .map((c) => c.split('.')[1])
          .map((value: string) => ({ name: stringUtils.toHuman(value), description: value, value })) ?? []
      );
    });
  }

  async onRun(args: Args): Promise<void> {
    const device = args.device;
    device?.setCapabilityValue(`dim.${args.endpoint.value}`, args.val);
    device?.triggerCapabilityListener(`dim.${args.endpoint.value}`, args.val);
  }
}
