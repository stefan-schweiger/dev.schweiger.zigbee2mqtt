'use strict';

import { FlowDeviceTriggerEntity, trigger } from '@basmilius/homey-common';
import type { Zigbee2MqttApp, Zigbee2MqttDevice } from '../../baseClasses';
import { stringUtils } from '../../utils';

type Args = { action: { value: string } };
type State = { value: string };

@trigger('action')
export class ActionDeviceTrigger extends FlowDeviceTriggerEntity<Zigbee2MqttApp, Zigbee2MqttDevice, Args, State> {
  async onInit(): Promise<void> {
    await super.onInit();

    this.card.registerArgumentAutocompleteListener('action', async (query, args) =>
      (args.device as Zigbee2MqttDevice)
        .getStore()
        .exposes?.find((f) => f.property === 'action' && f.type === 'enum')
        ?.values?.filter((x: string) => x.toLowerCase().startsWith(query.toLowerCase()))
        .map((value: string) => ({ name: stringUtils.toHuman(value), description: value, value })) ?? [],
    );
  }

  async onRun(args: Args, state: State): Promise<boolean> {
    return args.action.value === state.value;
  }
}
