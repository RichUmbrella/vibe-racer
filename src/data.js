// Shared game data. Racers are AI-model mascots; `species` selects the driver model in kart.js
// and the portrait in hud.js. `maker` is shown under the name in menus.
// stats are 1..5. `smarts` (1..5) sizes the mini "sub agent" fans in the crowd: smarter = bigger.
export const CHARACTERS = [
  { id: 'claude',   name: 'Claude',   maker: 'Anthropic',  species: 'clawd',   body: 0xd97757, accent: 0xf5e6d3, stats: { speed: 4, accel: 4, handling: 4, weight: 2 }, smarts: 5 },
  { id: 'chatgpt',  name: 'ChatGPT',  maker: 'OpenAI',     species: 'gpt',     body: 0x10a37f, accent: 0xffffff, stats: { speed: 4, accel: 3, handling: 3, weight: 4 }, smarts: 5 },
  { id: 'codex',    name: 'Codex',    maker: 'OpenAI',     species: 'codex',   body: 0x1f1f24, accent: 0xf5f5f5, stats: { speed: 4, accel: 4, handling: 3, weight: 3 }, smarts: 4 },
  { id: 'gemini',   name: 'Gemini',   maker: 'Google',     species: 'gemini',  body: 0x4285f4, accent: 0xb06ef0, stats: { speed: 3, accel: 4, handling: 5, weight: 2 }, smarts: 5 },
  { id: 'grok',     name: 'Grok',     maker: 'xAI',        species: 'grok',    body: 0x141414, accent: 0xf2f2f2, stats: { speed: 5, accel: 2, handling: 2, weight: 5 }, smarts: 4 },
  { id: 'llama',    name: 'Llama',    maker: 'Meta',       species: 'llama',   body: 0x0866ff, accent: 0xf2e8dc, stats: { speed: 3, accel: 3, handling: 4, weight: 4 }, smarts: 3 },
  { id: 'deepseek', name: 'DeepSeek', maker: 'DeepSeek',   species: 'whale',   body: 0x4d6bfe, accent: 0xffffff, stats: { speed: 4, accel: 3, handling: 3, weight: 4 }, smarts: 4 },
  { id: 'mistral',  name: 'Mistral',  maker: 'Mistral AI', species: 'lechat',  body: 0xfa520f, accent: 0xffd800, stats: { speed: 2, accel: 5, handling: 5, weight: 1 }, smarts: 3 },
  { id: 'copilot',  name: 'Copilot',  maker: 'Microsoft',  species: 'copilot', body: 0x0078d4, accent: 0x2bd9c4, stats: { speed: 3, accel: 4, handling: 4, weight: 3 }, smarts: 3 },
  { id: 'qwen',     name: 'Qwen',     maker: 'Alibaba',    species: 'qwen',    body: 0x615ced, accent: 0x34d1bf, stats: { speed: 3, accel: 5, handling: 3, weight: 3 }, smarts: 3 },
];

// speedMul scales every kart's top speed; aiSkill 0..1 drives AI quality.
export const DIFFICULTIES = [
  { id: 'rookie', name: 'Rookie', speedMul: 0.88, aiSkill: 0.72 },
  { id: 'pro',    name: 'Pro',    speedMul: 1.0,  aiSkill: 0.88 },
  { id: 'legend', name: 'Legend', speedMul: 1.13, aiSkill: 1.0 },
];

// Item ids are fixed (code uses them); names and icons follow the coding-agent theme.
export const ITEMS = {
  turbo:  { name: 'Hot Reload',     icon: '⚡', desc: 'Instant speed burst' },
  bolt:   { name: 'Stack Trace',    icon: '📜', desc: 'Fires straight ahead, ricochets off walls' },
  seeker: { name: 'Bug Report',     icon: '🐞', desc: 'Homes in on the racer ahead of you' },
  slick:  { name: 'Merge Conflict', icon: '⚠️', desc: 'Dropped behind you; spins out whoever hits it' },
  shield: { name: 'Try / Catch',    icon: '🛡️', desc: 'Catches one hit for 8 seconds' },
  storm:  { name: 'Rate Limit',     icon: '⏳', desc: 'Throttles every racer ahead of you' },
  forkbomb:      { name: 'Fork Bomb',         icon: '💣', desc: 'Three Stack Traces in a forward fan' },
  hallucination: { name: 'Hallucination',     icon: '📦', desc: 'Drops a fake item box behind you' },
  injection:     { name: 'Prompt Injection',  icon: '💉', desc: 'Scrambles the steering of the racer ahead' },
  firewall:      { name: 'Firewall',          icon: '🧱', desc: 'Drops a glowing wall across one lane' },
  blocker:       { name: 'Usage Blocker',     icon: '🚫', desc: 'A swarm of bad tokens wipes out the leader' },
  sudo:          { name: 'sudo',              icon: '⭐', desc: '6 s invincible, faster, bump to spin rivals' },
  autocomplete:  { name: 'Autocomplete',      icon: '🤖', desc: 'Autopilot on the racing line with a boost' },
  cachehit:      { name: 'Cache Hit',         icon: '💾', desc: '+3 tokens and a small boost' },
  gc:            { name: 'Garbage Collector', icon: '🧹', desc: 'Clears nearby item hazards, 2 s invulnerable' },
};

export const TOTAL_LAPS = 3;

// Tokens are the collectible coins: each held token adds TOKEN_SPEED_BONUS to top speed, up to MAX_TOKENS.
export const MAX_TOKENS = 10;
export const TOKEN_SPEED_BONUS = 0.01;

// Tracks: `id` is passed to createTrack(scene, renderer, id).
export const TRACKS = [
  { id: 'localhost', name: 'Localhost Lagoon', desc: 'Sunny coast where every build works on my machine.' },
  { id: 'datacenter', name: 'Cloud Nine Datacenter', desc: 'A tidy server hall. For about one lap.' },
  { id: 'context', name: 'The Context Window', desc: 'A long chat. It gets shorter every lap.' },
];

export const CUPS = [
  { id: 'hello-world', name: 'Hello World Cup', tracks: ['localhost', 'datacenter', 'context'] },
];

// Grand Prix points by finishing place (1st..8th).
export const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
