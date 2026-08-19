/** Public, framework-agnostic core surface. Keep React, Electron, and MCP out of this barrel. */
export * from './api/errors';
export * from './api/broker';
export * from './api/types';
export * from './compiler/html';
export * from './model/manifest';
export * from './model/manifest-utils';
export * from './model/order-key';
export * from './transformer/tree';
export * from './workspace/document';
