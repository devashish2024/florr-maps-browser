// ID/name reference catalog for the map browser. Petal rendering is not currently a viewer feature.
export const petalmap = new Map([
  [122, "Conch"],
  [123, "Ink"],
  [124, "Anchor"],
  [125, "Tentacle"],
  [126, "Pistol Claw"],
  [128, "Curl"],
  [129, "Seed"],
  [130, "Prism"],
  [131, "Jaw"],
  [132, "Orchid"],
  [133, "Sickle"],
  [127, "Cannon"],
]);

export const revpetalmap = new Map(
  [...petalmap].map(([id, name]) => [name.toLowerCase(), id])
);