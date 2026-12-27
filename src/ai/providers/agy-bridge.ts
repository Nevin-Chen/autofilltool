import { createLocalBridge, type LocalBridgeStreamParams } from './local-bridge';

export const AGY_BRIDGE_DEFAULT_MODEL = 'gemini-4-hydrogen-high';
export const AGY_BRIDGE_DEFAULT_BASE = 'http://localhost:11436';

export type AgyBridgeStreamParams = LocalBridgeStreamParams;

const bridge = createLocalBridge({
  defaultBase: AGY_BRIDGE_DEFAULT_BASE,
  defaultApiKey: 'agy-bridge',
});

export const streamAgyBridge = bridge.stream;
export const resolveEndpoint = bridge.resolveEndpoint;
export const resolveRawEndpoint = bridge.resolveRawEndpoint;
export const resolveOriginForPermission = bridge.resolveOriginForPermission;
