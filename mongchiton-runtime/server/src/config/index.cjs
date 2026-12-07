function positive(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw Error('Invalid config: ' + name);
  return value;
}
module.exports = {
  saveIntervalMs: positive('SAVE_INTERVAL_MS', 1000),
  sessionTtlMs: positive('SESSION_TTL_MS', 3600000),
  maxConnections: positive('MAX_CONNECTIONS', 500),
  packetRate: positive('PACKET_RATE', 200),
  packetBurst: positive('PACKET_BURST', 400),
  maxBufferedBytes: positive('MAX_BUFFERED_BYTES', 1048576),
  // Name-only login without a password: tests and offline development only.
  openLogin: process.env.OPEN_LOGIN === '1',
  // Admin panel (/admin/): off unless ADMIN_TOKEN has >= 16 characters; loopback only unless ADMIN_REMOTE=1.
  adminToken: process.env.ADMIN_TOKEN || '',
  adminRemote: process.env.ADMIN_REMOTE === '1',
  // No token at all, for run.sh / run.bat on a developer machine. Ignored with ADMIN_REMOTE=1.
  adminLocal: process.env.ADMIN_LOCAL === '1',
  // Player Bot AI: on by default for normal server runs, off during isolated STATE_FILE tests unless PLAYER_BOTS=1.
  playerBots: process.env.PLAYER_BOTS !== undefined ? process.env.PLAYER_BOTS === '1' : !process.env.STATE_FILE,
};
