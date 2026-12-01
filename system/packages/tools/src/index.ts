/**
 * @fm1box/tools — the tool system every product action runs through: the ToolRegistry (validation, permissions,
 * policy, operator approval, timeout, cancellation, audit), the DefaultPolicy, the HostServices contract handed
 * to package tool registrations, and the MCP server / client for extensions.
 */
export * from './registry';
export * from './policy';
export * from './host';
export * from './mcp';
