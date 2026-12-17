# Research: Handling Zigbee2MQTT Device Renames

## Overview

When a device or group is renamed in Zigbee2MQTT (Z2M), its MQTT topic changes from `zigbee2mqtt/old_name` to `zigbee2mqtt/new_name`. The app currently uses `friendly_name` as the MQTT topic identifier for subscribing and publishing, so a rename silently breaks all communication with the renamed device — it stops receiving state updates and can no longer send commands.

## How Z2M Rename Works (MQTT Protocol)

When a device is renamed in Z2M, the following MQTT messages are published in order:

| # | Topic | Payload | Retained |
|---|-------|---------|----------|
| 1 | `zigbee2mqtt/old_name` | `""` (empty, clears retained state) | Yes |
| 2 | `zigbee2mqtt/old_name/availability` | `""` (empty) | Yes |
| 3 | `zigbee2mqtt/bridge/devices` | Full device list with updated friendly_name | Yes |
| 4 | `zigbee2mqtt/new_name` | Current device state | Yes |
| 5 | `zigbee2mqtt/bridge/response/device/rename` | `{"data":{"from":"old","to":"new"},"status":"ok"}` | No |

**Key facts:**
- There is **no** `bridge/event` published for renames (only for join/leave/interview)
- `bridge/devices` (or `bridge/groups` for group renames) **is republished** with updated names
- The `ieee_address` and `data.id` remain stable — only `friendly_name` changes
- Old topics are cleared with empty retained messages; new topics get state immediately

## Current Identity Model

### Device identity chain

```
Homey device.getData().id  →  ieee_address (stable, set at pairing time)
device.getSetting('friendly_name')  →  Z2M friendly_name (set during init, NOT updated on rename)
device.deviceId (getter)  →  friendly_name || getData().id  (prefers friendly_name)
```

### Where `deviceId` (friendly_name) is used as MQTT topic

| Location | Usage | Impact of rename |
|----------|-------|-----------------|
| `baseClasses.ts:156` | `app.setDeviceListener(this.deviceId, ...)` | Subscribes to wrong topic — stops receiving state updates |
| `baseClasses.ts:119` | `app.setDeviceProperties(this.deviceId, ...)` | Publishes to wrong `/set` topic — commands don't work |
| `baseClasses.ts:144` | `app.setDeviceProperties(this.deviceId, ...)` (color) | Same — color commands fail |
| `EffectAction.ts:26` | `app.setDeviceProperties(device.deviceId, ...)` | Effect flow action publishes to wrong topic |
| `app.ts:120` | `const deviceTopic = baseTopic/${id}` | MQTT subscription created with friendly_name |
| `app.ts:142` | `getBridgeDevice(id)` inside setDeviceListener | Lookup by old friendly_name fails (see below) |
| `app.ts:159` | `baseTopic/${id}/set` | Publish target uses friendly_name |

### Where `getData().id` (ieee_address) is used — these are safe

| Location | Usage | Impact of rename |
|----------|-------|-----------------|
| `driver.ts:23` | `app.getBridgeDevice(device.getData().id)` | Looks up by ieee_address — **works correctly** |
| `driver.ts:42` | `onPairListDevices` filtering | Uses data.id — **safe** |
| `model.ts:235` | `data: { id: device.ieee_address }` | Stored at pairing time — **never changes** |

## The Problem in Detail

### Scenario: Device "Living Room Light" renamed to "Lounge Light" in Z2M

1. Z2M publishes updated `bridge/devices` list with `friendly_name: "Lounge Light"`
2. `app.ts` `handleMessage` receives this, rebuilds `bridgeDevices[]` with new names
3. `app.ts` emits `devices-changed` event
4. **In `driver.ts`**: The `devices-changed` handler calls `app.getBridgeDevice(device.getData().id)` — this looks up by `ieee_address`, finds the device, and sees it's still present. No availability change needed. **Nothing happens.**
5. **The device itself**: The `friendly_name` setting is still `"Living Room Light"`. The MQTT listener is still subscribed to `zigbee2mqtt/Living Room Light`. Z2M is now publishing to `zigbee2mqtt/Lounge Light`. **The device is deaf and mute.**

### What breaks specifically

- **State updates stop**: The MQTT `on('message')` handler in `setDeviceListener` still filters for `zigbee2mqtt/Living Room Light`, but messages now arrive on `zigbee2mqtt/Lounge Light`
- **Commands fail**: `setDeviceProperties` publishes to `zigbee2mqtt/Living Room Light/set`, but Z2M no longer listens on that topic
- **`getBridgeDevice(this.deviceId)` fails**: If the device tries to re-initialize, `this.deviceId` returns the old friendly_name, and `getBridgeDevice` won't find it (the new friendly_name doesn't match the old one, and the old friendly_name isn't an ieee_address)
- **The `friendly_name` setting displayed to the user is stale**

### Groups have the same problem

Groups use `data.id = String(group.id)` (numeric, stable), but the `deviceId` getter still prefers `friendly_name` from settings. Same MQTT topic mismatch after rename.

## Key Files and Their Roles

| File | Role |
|------|------|
| `app.ts` | MQTT connection, message routing, `setDeviceListener`/`setDeviceProperties`, `getBridgeDevice`/`getBridgeGroup` |
| `lib/baseClasses.ts` | `deviceId` getter (line 39), `applyCapabilities` which calls `setDeviceListener` and `setDeviceProperties` |
| `lib/model.ts` | `mapBridgeDevice` / `mapBridgeGroup` — maps raw Z2M data to `DeviceInfo`/`GroupInfo` |
| `drivers/device/device.ts` | Device init, `initializeDevice()`, `devices-changed` retry listener |
| `drivers/device/driver.ts` | `devices-changed` handler that checks device presence |
| `drivers/group/device.ts` | Group init, `initializeGroup()` |
| `drivers/group/driver.ts` | `groups-changed` handler that checks group presence |

## Detection Strategy Options

### Option A: Diff `bridge/devices` by ieee_address on `devices-changed`

When `bridge/devices` arrives (already handled in `app.ts`), compare each device's `friendly_name` against what the Homey device has stored. Match by `ieee_address` (stable). If a mismatch is detected, the device needs to update its subscription.

**Pros**: No new MQTT subscriptions needed; leverages existing `devices-changed` flow
**Cons**: Requires each device to re-check its friendly_name against bridge data on every `devices-changed` event

### Option B: Subscribe to `bridge/response/device/rename`

Subscribe to `zigbee2mqtt/bridge/response/device/rename` (and `.../group/rename`). The payload provides `{from, to}` explicitly.

**Pros**: Explicit rename detection with old/new mapping
**Cons**: Additional MQTT subscriptions; the rename response arrives before or around the same time as the updated `bridge/devices`, so ordering could be tricky

### Recommendation: Option A

Option A is simpler and more robust. The app already processes `bridge/devices` and emits `devices-changed`. The driver or device just needs to detect the friendly_name change and re-initialize. This also handles cases where the app starts after a rename happened (since `bridge/devices` is retained).

## MQTT Listener Cleanup Challenge

The current `setDeviceListener` in `app.ts` (line 115-148) adds an anonymous `on('message')` handler to the MQTT client and subscribes to the device topic. There is **no mechanism to remove this listener** or unsubscribe from the old topic. After a rename:

- The old `on('message')` handler remains registered (closure over old `deviceTopic`)
- The old MQTT topic subscription remains active
- A new `setDeviceListener` call would add another `on('message')` handler

This means `setDeviceListener` needs to be refactored to support cleanup/re-subscription. Currently the listener count is bounded by `MAX_LISTENERS = 200`, but stale listeners accumulate on each rename without cleanup.

## Constraints and Gotchas

1. **`applyCapabilities` calls `setDeviceListener`**: Re-initializing a device via `initializeDevice()` → `applyCapabilities()` will call `setDeviceListener` with the new `deviceId`. But the old listener is still active, creating duplicates.
2. **Capability listeners are re-registered**: `applyCapabilities` re-registers all capability listeners, which use `this.deviceId` in their closures. Since `deviceId` is a getter that reads from settings, if settings are updated before `applyCapabilities` runs, the closures will use the new name. This is correct behavior.
3. **The `deviceId` getter is dynamic**: `this.getSetting('friendly_name')` reads current settings. So updating the `friendly_name` setting propagates to all future `deviceId` calls, including in-flight capability listener closures. No need to restart the device.
4. **`getBridgeDevice` lookup in `setDeviceListener`**: Line 142 (`this.getBridgeDevice(id)`) inside `setDeviceListener` uses the `id` parameter (captured once). After a rename, this lookup with the old name would fail. The new listener (with new name) would work.
5. **Groups also need handling**: Group renames follow the same pattern via `bridge/groups`.

## Relevant Tests

No test files were found in the project. The codebase does not currently have automated tests.
