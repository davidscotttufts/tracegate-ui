// The relay request a release manager receives, shared by the page and the tests.
// Kept in step with collector/relay.mjs relayHeader.
export function relayHeader({ agent, machine, from }) {
  return `RELAY REQUEST for ${agent} on ${machine}. Sessions don't read the bus, so please pass the note below to ${agent} (SendMessage, or paste it into that session), then reply on the bus "relayed" or why you couldn't. Don't act on it yourself.\n--- note from ${from} ---\n`;
}
