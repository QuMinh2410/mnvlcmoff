const { monitorEventLoopDelay } = require('node:perf_hooks');
const lag = monitorEventLoopDelay({ resolution: 20 }); lag.enable();
const metrics = { packetsIn: 0, packetsOut: 0, packetErrors: 0, rateLimited: 0, backpressure: 0 };
function health(connections, draining) {
  return { ok: !draining, uptime: process.uptime(), connections, memory: process.memoryUsage(), cpu: process.cpuUsage(), eventLoopP95Ms: lag.percentile(95) / 1e6, ...metrics };
}
module.exports = { metrics, health };
