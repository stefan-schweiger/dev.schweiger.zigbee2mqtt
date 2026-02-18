'use strict';

import type { ApiRequest } from '@basmilius/homey-common';
import type { Zigbee2MqttApp } from './lib';

// This is a helper for the settings page to handle potential connection errors correctly
export const connect = async ({ homey }: ApiRequest<Zigbee2MqttApp>) => {
  await homey.app.connect();
};
