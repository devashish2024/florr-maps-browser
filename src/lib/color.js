export const RarityColor = {
  Common: "#7eef6d",
  Unusual: "#ffe65d",
  Rare: "#4d52e3",
  Epic: "#861fde",
  Legendary: "#de1f1f",
  Mythic: "#1fdbde",
  Ultra: "#ff2b75",
  Super: "#2bffa3",
  Eternal: "#ffffff",
  Unique: "#555555",
};

export const RARITY_ID_TO_NAME = {
  0: "Common",
  1: "Unusual",
  2: "Rare",
  3: "Epic",
  4: "Legendary",
  5: "Mythic",
  6: "Ultra",
  7: "Super",
  8: "Eternal",
  9: "Unique",
};

const RARITY_NAME_TO_ID = Object.fromEntries(
  Object.entries(RARITY_ID_TO_NAME).map(([id, name]) => [name.toLowerCase(), Number(id)])
);

export const rarityFromDiff = (diff) => {
  if (typeof (diff) !== "number") return "Unusual";
  if (!Number.isFinite(diff)) return "Unusual";

  if (diff < 0) return "Common";
  if (diff < 10) return "Unusual";
  if (diff < 20) return "Rare";
  if (diff < 30) return "Epic";
  if (diff < 45) return "Legendary";
  if (diff < 65) return "Mythic";
  return "Ultra";
};

export const rarityFromId = (id) => {
  if (!Number.isInteger(id)) return null;
  return RARITY_ID_TO_NAME[id] || null;
};

export const rarityIdFromValue = (value) => {
  if (typeof value === "number" && Number.isInteger(value)) {
    return RARITY_ID_TO_NAME[value] ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    return RARITY_ID_TO_NAME[id] ? id : null;
  }
  return RARITY_NAME_TO_ID[trimmed.toLowerCase()] ?? null;
};

export const colorFromRarity = (rarity) => {
  return RarityColor[rarity] || RarityColor.Unusual;
};

export const colorFromDiff = (diff) => {
  return colorFromRarity(rarityFromDiff(diff));
};

export const effectiveRarityFromSpawner = (difficulty, forceRarity, maxRarity) => {
  const baseRarity = rarityFromDiff(difficulty);
  const forcedRarity = rarityFromId(rarityIdFromValue(forceRarity));
  const maxRarityId = rarityIdFromValue(maxRarity);
  const maxRarityName = rarityFromId(maxRarityId);
  const selectedRarity = forcedRarity || baseRarity;
  const effectiveRarity = maxRarityId != null && RARITY_NAME_TO_ID[selectedRarity.toLowerCase()] > maxRarityId
    ? maxRarityName
    : selectedRarity;

  return {
    baseRarity,
    forcedRarity,
    maxRarity: maxRarityName,
    effectiveRarity,
    effectiveColor: colorFromRarity(effectiveRarity),
  };
};
