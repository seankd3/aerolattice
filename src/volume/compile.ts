async function fetchKernel() {
  const response = await fetch(new URL('./lattice.wasm', import.meta.url));
  if (!response.ok) throw Error('Failed to load the 3D solver. Refresh to try again.');
  return response.arrayBuffer();
}
let source: Promise<ArrayBuffer> | undefined;
function bytes() {
  return (source ??= fetchKernel().catch((e) => {
    source = undefined;
    throw e;
  }));
}
export async function compileKernel() {
  return WebAssembly.compile(await bytes());
}
export async function kernelId() {
  const hash = await crypto.subtle.digest('SHA-256', await bytes());
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
}
