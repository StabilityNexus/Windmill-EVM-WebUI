/** Load ethers on demand so the initial bundle stays small. */
export async function loadEthers(): Promise<typeof import('ethers')> {
  return import('ethers');
}
