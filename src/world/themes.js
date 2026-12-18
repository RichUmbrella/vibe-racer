// Per-track look: sky, fog, lights, terrain/water palette, prop set and density. Colours are sRGB hex.
// Add a new theme object here and pass it to createTrack's world builders to restyle a track.
export const SUNNY_COVE = {
  name: 'SUNNY COVE CIRCUIT',
  sky: {
    horizon: 0xcbe7fd, mid: 0x82bcfa, zenith: 0x397ce5,
    sunColor: 0xfff6e2, sunDir: [-0.42, 0.74, -0.53], // direction toward the sun (late morning, over the sea)
    wisps: 0.45, // faint high cloud streaks in the dome shader
    clouds: 46, cloudShade: 0xadbccf,
  },
  fog: { near: 380, far: 3000 }, // colour = sky.horizon
  light: {
    sun: 2.7, hemiSky: 0xcee7ff, hemiGround: 0x9ecb82, hemi: 1.05, env: 0.6,
    shadowMap: 2048, shadowBox: 70,
  },
  terrain: {
    grassA: 0x7fd24c, grassB: 0x4fae3c, meadow: 0xb6e05a, blossom: 0xf2e27a, mown: 0x8edb5c,
    sand: 0xf6e1a2, wetSand: 0xdcc185,
    rock: [0xbf9369, 0xdab589, 0xebd4a8], // cliff strata bands
    hills: 36, mesas: 44, // rolling hill and plateau heights
  },
  water: { shallow: 0x82eedf, turquoise: 0x19bece, deep: 0x0069b5 },
  props: {
    trees: 420, treeTints: [0xffffff, 0xd8ffcc, 0xfff0b0, 0xcfe8ff],
    palms: 110, bushes: 900, flowerClusters: 150, grassTufts: 70000, flowerColors: [0xff5a8a, 0xffd21a, 0xffffff, 0xff3b3b, 0xb070ff, 0xff9a2a, 0x6ad0ff],
    rocks: 180, rockColors: [0xc8c0b0, 0xb5a892, 0xd8cdb8, 0x9e978c],
    fences: true, flags: true, banners: true, flagColors: [0xff3b5c, 0x1f9bff, 0xffd21a, 0xc44dff, 0x14c86a, 0xff8a1a],
    windmills: 7, balloons: 8, blimps: 2, flocks: 3, butterflies: 70, boats: 10, fish: 6,
    fireworks: true, signs: 14, lighthouse: true,
  },
};
