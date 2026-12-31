// Stands in for src/docker.js on the website: a web page runs no nodes, so every one of them is off.
const nothing = async () => { throw new Error('No node runs in a web page.'); };
export const dockerState = async () => ({ state: 'running', version: 'none', desktop: true, memBytes: 0 });
export const containers = async () => ({});
export const volumes = async () => new Set();
export const innerDisk = async () => null;
export const desktopDisk = () => ({ folder: null, limitBytes: null });
export const containerName = (service) => `bitcoiner-${service}-1`;
export const openDocker = nothing, up = nothing, stop = nothing, removeData = nothing, logs = nothing, exec = nothing, docker = nothing, web = nothing, compose = nothing, why = nothing;
export const volumeName = (service) => `bitcoiner_${service}`;
