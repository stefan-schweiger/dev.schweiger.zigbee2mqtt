'use strict';

import { FlowActionEntity, action } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { stringUtils } from '../../utils';

type Args = { device: Zigbee2MqttDevice; endpoint: { value: string }; val: string };

@action('onoff.endpoint')
export class OnOffEndpointAction extends FlowActionEntity<Zigbee2MqttApp, Args> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('endpoint', async (_query, args) => {
      const device = args.device as Zigbee2MqttDevice;
      return (
        device
          .getCapabilities()
          .filter((c) => c.startsWith('onoff.'))
          .map((c) => c.split('.')[1])
          .map((value: string) => ({ name: stringUtils.toHuman(value), description: value, value })) ?? []
      );
    });
  }

  async onRun(args: Args): Promise<void> {
    const device = args.device;
    device?.setCapabilityValue(`onoff.${args.endpoint.value}`, args.val === 'on');
    device?.triggerCapabilityListener(`onoff.${args.endpoint.value}`, args.val === 'on');
  }
}
