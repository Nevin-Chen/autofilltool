import { createLocalBridge, type LocalBridgeStreamParams } from './local-bridge';

export const CLAUDE_BRIDGE_DEFAULT_MODEL = 'opus';
export const CLAUDE_BRIDGE_DEFAULT_BASE = 'http://localhost:11435';

export type ClaudeBridgeStreamParams = LocalBridgeStreamParams;

const bridge = createLocalBridge({
  defaultBase: CLAUDE_BRIDGE_DEFAULT_BASE,
  defaultApiKey: 'claude-bridge',
});

export const streamClaudeBridge = bridge.stream;
export const resolveEndpoint = bridge.resolveEndpoint;
export const resolveRawEndpoint = bridge.resolveRawEndpoint;
export const resolveOriginForPermission = bridge.resolveOriginForPermission;
