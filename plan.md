# Plan: Handle Zigbee2MQTT Device Renames

## Goal

When a device or group is renamed in Zigbee2MQTT, the app should detect the change and seamlessly re-subscribe MQTT topics so the device continues receiving state updates and sending commands under the new name.

Currently, a rename silently breaks the device: the MQTT listener is bound to the old `friendly_name` topic, so state updates stop and commands go to the wrong topic.

## Approach

**Detection via `bridge/devices` diffing (Option A from research)**. When Z2M republishes `bridge/devices` after a rename, the app already receives this and emits `devices-changed`. Each driver's `devices-changed` handler will compare the bridge device's `friendly_name` against the Homey device's stored setting. A mismatch (matched by stable `ieee_address`) means a rename happened.

**MQTT listener cleanup**. The current `setDeviceListener` creates anonymous MQTT handlers with no way to remove them. We'll refactor it to track listeners in a map, and add `removeDeviceListener` to unsubscribe from old topics and remove the handler.

**Re-initialization**. On rename detection, the device cleans up its old MQTT listener, then re-runs `initializeDevice()`/`initializeGroup()` which updates settings and re-subscribes under the new name.

**Stable lookups**. Change `initializeDevice`/`initializeGroup` to look up bridge data using `getData().id` (ieee_address / numeric group ID) instead of `this.deviceId` (friendly_name). This makes initialization rename-proof and also fixes first-boot after an offline rename.

## Files to Modify

### 1. `lib/baseClasses.ts` — Add `removeDeviceListener` abstract method

Add the abstract method to `Zigbee2MqttApp` so it's available throughout the app.

```typescript
// In Zigbee2MqttApp, after line 16:
abstract removeDeviceListener(id: string): Promise<void>;
```

### 2. `app.ts` — Track listeners and implement `removeDeviceListener`

**Add a listener tracking map** (after line 29):

```typescript
// eslint-disable-next-line @typescript-eslint/no-explicit-any
private deviceListeners = new Map<string, { handler: (topic: string, payload: Buffer) => void; topics: string[] }>();
```

**Refactor `setDeviceListener`** to store the handler as a named function and track it:

```typescript
async setDeviceListener(id: string, callback: (payload: any) => void) {
  if (!this.mqttClient || this.mqttClient.disconnected) {
    throw new Error('Not connected to MQTT server');
  }

  // Clean up existing listener for this id if present
  await this.removeDeviceListener(id);

  const deviceTopic = `${this.baseTopic}/${id}`;
  const topics = [deviceTopic, `${deviceTopic}/availability`];

  const handler = (topic: string, payload: Buffer) => {
    switch (topic) {
      case deviceTopic:
        callback(objectUtils.flatten(JSON.parse(payload.toString())));
        break;
      case `${deviceTopic}/availability`: {
        const availability = JSON.parse(payload.toString());
        this.log(`${deviceTopic}/availability`, { availability: availability.state });
        callback({ availability: availability.state });
        break;
      }
    }
  };

  this.deviceListeners.set(id, { handler, topics });
  this.mqttClient.on('message', handler);

  for (const t of topics) {
    await this.mqttClient.subscribeAsync(t);
  }

  // try to get the current device state immediately
  const getableProp = this.getBridgeDevice(id)?.store.exposes.find((e) => (e.access & Access.Get) === Access.Get);
  const getable = getableProp && { [getableProp?.property ?? '']: '' };

  if (getable) {
    await this.mqttClient.publishAsync(`${deviceTopic}/get`, JSON.stringify(objectUtils.unflatten(getable)));
  }
  this.log(`Subscribed to ${deviceTopic}`);
}
```

**Add `removeDeviceListener`**:

```typescript
async removeDeviceListener(id: string): Promise<void> {
  const entry = this.deviceListeners.get(id);
  if (!entry || !this.mqttClient) return;

  this.mqttClient.removeListener('message', entry.handler);

  if (!this.mqttClient.disconnected) {
    for (const t of entry.topics) {
      await this.mqttClient.unsubscribeAsync(t);
    }
  }

  this.deviceListeners.delete(id);
  this.log(`Unsubscribed from ${this.baseTopic}/${id}`);
}
```

### 3. `drivers/device/device.ts` — Use stable ID for lookup, add rename handler

**Change `initializeDevice` to use `getData().id`** for the bridge lookup:

```typescript
private async initializeDevice() {
  const deviceInfo = this.app.getBridgeDevice(this.getData().id);

  if (!deviceInfo) {
    throw new Error(`Device ${this.getData().id} not found`);
  }

  // ... rest stays the same
}
```

**Also fix `onInit`** to use `getData().id` for the initial bridge check:

```typescript
async onInit() {
  await this.setUnavailable('initializing', 'Initializing');

  if (this.app.getBridgeDevice(this.getData().id)) {
    // ... rest stays the same
  }
  // ...
}
```

**Add rename handler** as a public method:

```typescript
async onDeviceRenamed(oldName: string) {
  this.log(`Device renamed from "${oldName}" to "${this.app.getBridgeDevice(this.getData().id)?.settings.friendly_name}"`);
  await this.app.removeDeviceListener(oldName);
  await this.initializeDevice();
}
```

### 4. `drivers/device/driver.ts` — Detect rename in `devices-changed` handler

Extend the existing `devices-changed` handler to check for friendly_name changes:

```typescript
this.homey.app.on('devices-changed', () => {
  for (const device of this.getDevices() as Zigbee2MqttDevice[]) {
    const bridgeDevice = this.app.getBridgeDevice(device.getData().id);
    if (bridgeDevice) {
      const availability = device.getAvailability();
      if (!availability.state && availability.reason === 'device-not-found') {
        device.setAvailable();
      }

      // Detect rename: compare stored friendly_name with bridge data
      const storedName = device.getSetting('friendly_name');
      if (storedName && storedName !== bridgeDevice.settings.friendly_name) {
        device.onDeviceRenamed(storedName).catch((e) => device.error('Rename handling failed', e));
      }
    } else {
      device.setUnavailable('device-not-found', 'Device removed or disabled');
    }
  }
});
```

Note: `onDeviceRenamed` needs to be accessible from the driver. Since `Device` extends `Zigbee2MqttDevice` which extends `Zigbee2MqttBaseDevice` which extends `Device<App, Driver>`, the driver's `getDevices()` returns the concrete `Device` instances. We need to either:
- Make `onDeviceRenamed` a method on `Zigbee2MqttDevice` (base class), or
- Cast in the driver

Best approach: add it to `Zigbee2MqttBaseDevice` as a concrete method since the logic is the same for devices and groups.

### 5. `lib/baseClasses.ts` — Add `onRenamed` to `Zigbee2MqttBaseDevice`

Add a `onRenamed` method on the shared base that both device and group drivers can call:

```typescript
// In Zigbee2MqttBaseDevice, after the setUnavailable method:
async onRenamed(oldName: string): Promise<void> {
  this.log(`Renamed from "${oldName}", re-initializing MQTT listener`);
  await this.app.removeDeviceListener(oldName);
}
```

This handles the MQTT cleanup. The concrete device/group classes override it to also call their respective `initializeDevice`/`initializeGroup`.

### 6. `drivers/device/device.ts` — Override `onRenamed`

```typescript
async onRenamed(oldName: string) {
  await super.onRenamed(oldName);
  await this.initializeDevice();
}
```

### 7. `drivers/group/device.ts` — Use stable ID for lookup, add rename handler

**Change `initializeGroup` to use `getData().id`**:

```typescript
private async initializeGroup() {
  const groupInfo = this.app.getBridgeGroup(this.getData().id);

  if (!groupInfo) {
    throw new Error(`Group ${this.getData().id} not found`);
  }

  // ... rest stays the same
}
```

**Also fix `onInit`** to use `getData().id`:

```typescript
if (this.app.getBridgeGroup(this.getData().id)) {
```

**Override `onRenamed`**:

```typescript
async onRenamed(oldName: string) {
  await super.onRenamed(oldName);
  await this.initializeGroup();
}
```

### 8. `drivers/group/driver.ts` — Detect rename in `groups-changed` handler

```typescript
this.homey.app.on('groups-changed', () => {
  for (const device of this.getDevices() as Zigbee2MqttGroup[]) {
    const groupId = device.getData().id;
    const bridgeGroup = this.app.getBridgeGroup(groupId);
    if (bridgeGroup) {
      const availability = device.getAvailability();
      if (!availability.state && availability.reason === 'group-not-found') {
        device.setAvailable();
      }

      // Detect rename
      const storedName = device.getSetting('friendly_name');
      if (storedName && storedName !== bridgeGroup.settings.friendly_name) {
        device.onRenamed(storedName).catch((e) => device.error('Rename handling failed', e));
      }
    } else {
      device.setUnavailable('group-not-found', 'Group removed');
    }
  }
});
```

## Considerations and Trade-offs

### Why Option A (diff bridge/devices) over Option B (subscribe to rename response)?

- No additional MQTT subscription needed
- Handles renames that happened while app was offline (retained `bridge/devices` has the new name)
- Leverages the existing `devices-changed` event flow
- The bridge device list is the source of truth

### Why add `onRenamed` to `Zigbee2MqttBaseDevice` instead of handling entirely in the driver?

- The MQTT cleanup logic (`removeDeviceListener`) is generic
- The concrete device/group classes already have `initializeDevice`/`initializeGroup` as private methods
- Putting `onRenamed` on the base keeps the pattern clean: driver detects, device handles

### Why change `initializeDevice`/`initializeGroup` to use `getData().id`?

- `getData().id` is stable (ieee_address for devices, numeric id for groups) and always matches
- `this.deviceId` returns the old friendly_name before settings update, causing lookup failures
- This also fixes a latent bug: if the app starts after a rename happened while offline, the old `friendly_name` in settings wouldn't match the bridge data

### What about the `setDeviceListener` self-cleanup?

The refactored `setDeviceListener` calls `removeDeviceListener(id)` at the start. This means even without explicit rename handling, calling `setDeviceListener` with the same `id` twice won't leak listeners. However, on a rename the `id` changes, so explicit cleanup of the old id is still needed.

## Risks

1. **MQTT handler type mismatch**: The `mqtt` library's `on('message')` handler signature is `(topic: string, payload: Buffer)`. The current code passes this to a closure. The refactored version stores a named reference to this handler for `removeListener`. We need to ensure the handler signature matches exactly.

2. **Race condition**: If `devices-changed` fires rapidly (multiple renames in quick succession), `onRenamed` could overlap. The `async` nature means two calls could interleave. Mitigation: `setDeviceListener` already cleans up before re-subscribing, so double-calls are safe (just wasteful).

3. **Homey `setSettings` propagation**: After `initializeDevice` calls `setSettings({friendly_name: newName})`, the `onSettings` handler fires. Currently it only reacts to `device_class` changes, so this is safe.

## Task Breakdown

- [x] Add `abstract removeDeviceListener(id: string): Promise<void>` to `Zigbee2MqttApp` in `lib/baseClasses.ts`
- [x] Add `onRenamed(oldName: string)` method to `Zigbee2MqttBaseDevice` in `lib/baseClasses.ts`
- [x] Add `deviceListeners` map to `App` in `app.ts`
- [x] Refactor `setDeviceListener` in `app.ts` to track handler and self-cleanup
- [x] Implement `removeDeviceListener` in `app.ts`
- [x] Change `initializeDevice()` in `drivers/device/device.ts` to use `getData().id`
- [x] Change `onInit()` in `drivers/device/device.ts` to use `getData().id`
- [x] Add `onRenamed` override in `drivers/device/device.ts`
- [x] Add rename detection to `devices-changed` handler in `drivers/device/driver.ts`
- [x] Change `initializeGroup()` in `drivers/group/device.ts` to use `getData().id`
- [x] Change `onInit()` in `drivers/group/device.ts` to use `getData().id`
- [x] Add `onRenamed` override in `drivers/group/device.ts` (renamed to `onBridgeRenamed` to avoid Homey SDK collision)
- [x] Add rename detection to `groups-changed` handler in `drivers/group/driver.ts`
- [x] Verify TypeScript compiles without errors
