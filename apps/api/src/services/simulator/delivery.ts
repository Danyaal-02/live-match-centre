import type { ExtrasType, WicketType } from "../../models/Ball";
import type { DeliveryInput } from "../../types";

const WICKET_TYPES: readonly WicketType[] = ["bowled", "caught", "lbw", "run_out", "stumped"];

export function generateRandomDelivery(rng: () => number = Math.random): DeliveryInput {
  const roll = rng();

  if (roll < 0.06) {
    return {
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.09) {
    const batRuns = rng() < 0.5 ? 0 : rng() < 0.75 ? 1 : 4;
    return {
      runsOffBat: batRuns,
      extras: { type: "noball", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.12) {
    const extraType: ExtrasType = rng() < 0.5 ? "bye" : "legbye";
    return {
      runsOffBat: 0,
      extras: { type: extraType, runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.18) {
    const wicketIdx = Math.min(WICKET_TYPES.length - 1, Math.floor(rng() * WICKET_TYPES.length));
    const wicketType = WICKET_TYPES[wicketIdx] ?? "caught";
    return {
      runsOffBat: 0,
      extras: { type: "none", runs: 0 },
      isWicket: true,
      wicketType,
    };
  }
  if (roll < 0.42) {
    return { runsOffBat: 0, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.72) {
    return { runsOffBat: 1, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.82) {
    return { runsOffBat: 2, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.84) {
    return { runsOffBat: 3, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.95) {
    return { runsOffBat: 4, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  return { runsOffBat: 6, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
}
