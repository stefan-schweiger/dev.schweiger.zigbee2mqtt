'use strict';

import { FlowDeviceTriggerEntity, trigger } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { stringUtils } from '../../utils';

type Args = { endpoint: { value: string }; val: string };
type State = { endpoint: string; value: boolean };

@trigger('onoff.endpoint')
export class OnOffEndpointDeviceTrigger extends FlowDeviceTriggerEntity<Zigbee2MqttApp, Zigbee2MqttDevice, Args, State> {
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

  async onRun(args: Args, state: State): Promise<boolean> {
    return args.endpoint.value === state.endpoint && (args.val === 'on') === state.value;
  }
}
