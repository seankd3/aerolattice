import { BufferGeometry, BufferAttribute, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import { triangles, type Setup } from './model.ts';

export function skin(c: Setup) {
  const raw = new BufferGeometry();
  raw.setAttribute('position', new BufferAttribute(triangles(c), 3));
  const smooth = mergeVertices(raw, 0.0001);
  // Skip collapsed faces at the poles and the two wingtip seams.
  const indices = smooth.index!.array;
  const faces: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      d = indices[i + 2];
    if (a !== b && a !== d && b !== d) faces.push(a, b, d);
  }
  smooth.setIndex(faces);
  smooth.computeVertexNormals();
  raw.dispose();
  return smooth;
}
export function exportShape(c: Setup) {
  const mesh = new Mesh(skin(c), new MeshBasicMaterial());
  const result = new STLExporter().parse(mesh, { binary: true });
  mesh.geometry.dispose();
  mesh.material.dispose();
  return new Blob([new Uint8Array(result.buffer).slice()], { type: 'model/stl' });
}
export async function readSTL(file: File) {
  if (file.size > 8_000_000 || file.size < 84) throw Error('Use an STL between 84 bytes and 8 MB.');
  const data = await file.arrayBuffer();
  // Reject malformed binary facet counts before STLLoader allocates vertex arrays.
  const count = new DataView(data).getUint32(80, true);
  if (84 + 50 * count !== file.size) {
    // Match the loader's ASCII detection exactly before handing it a count.
    const prefix = String.fromCharCode(...new Uint8Array(data, 0, 10));
    if (!/^(?:\xEF\xBB\xBF)?\s*solid\b/.test(prefix) || prefix.indexOf('solid') > 4)
      throw Error('Invalid STL header.');
  }
  if (84 + 50 * count === file.size && count > 100000) throw Error('Limit the model to 100,000 triangles.');
  const geometry = new STLLoader().parse(data);
  const position = geometry.getAttribute('position');
  if (
    !position ||
    !position.count ||
    position.count > 300000 ||
    position.count % 3 ||
    !position.array.every(Number.isFinite)
  )
    throw Error('Invalid mesh. Limit the model to 100,000 triangles.');
  geometry.center();
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new Vector3());
  if (Math.min(size.x, size.y, size.z) <= 0) throw Error('Use a solid mesh.');
  const scale = Math.min(32 / size.x, 24 / size.y, 46 / size.z);
  geometry.scale(scale, scale, scale);
  const vertices = new Float32Array(position.array);
  if (!vertices.every(Number.isFinite)) throw Error('Invalid model scale.');
  geometry.dispose();
  return { name: file.name, vertices };
}
