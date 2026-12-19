/** Assets a user can hold. Amounts are always integers in the asset's smallest unit. */
export enum Asset {
  /** Iranian Rial. */
  IRR = 'IRR',
  /** Gold, in milligrams. */
  GOLD = 'GOLD',
}

export const ASSET_UNIT: Record<Asset, string> = {
  [Asset.IRR]: 'RIAL',
  [Asset.GOLD]: 'MILLIGRAM',
};
