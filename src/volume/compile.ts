export async function compileKernel() {
  const response = await fetch(new URL('./lattice.wasm', import.meta.url));
  if (!response.ok) throw Error('Failed to load the 3D solver. Refresh to try again.');
  return WebAssembly.compile(await response.arrayBuffer());
}
