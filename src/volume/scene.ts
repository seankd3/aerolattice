import { contour } from './surface.ts';
import { difference, differenceRanges } from './compare.ts';
import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { type Setup, type Vec } from './model.ts';
import { type Layers, Flow, palette, scalars, type Scalar } from './flow.ts';
import { skin } from './mesh.ts';

type View = 'Orbit' | 'Side' | 'Top' | 'Front';
export const views: View[] = ['Orbit', 'Side', 'Top', 'Front'];
const cameras: Record<View, Vec> = {
  Orbit: [-0.56, 0.55, 1],
  Side: [0, 0, 1],
  Top: [0, 1, 0.0001],
  Front: [-1, 0, 0],
};

function dispose(root: T.Object3D) {
  root.traverse((child) => {
    if (child instanceof T.Mesh || child instanceof T.Line || child instanceof T.Points) {
      if (child instanceof T.InstancedMesh) child.dispose();
      child.geometry.dispose();
      child.material.map?.dispose();
      child.material.dispose();
    }
  });
  root.clear();
}
function makeColorMap(mode: Scalar) {
  const stops = palette(mode).map((s) => new T.Color(s));
  const { min, max } = scalars[mode];
  const lut = Array.from({ length: 256 }, (_, i) => {
    const x = (i * (stops.length - 1)) / 255,
      lo = Math.min(stops.length - 2, Math.floor(x));
    return stops[lo].clone().lerp(stops[lo + 1], x - lo);
  });
  return (v: number) => lut[Math.max(0, Math.min(255, Math.round(((v - min) * 255) / (max - min))))];
}

const maps = new Map<Scalar, ReturnType<typeof makeColorMap>>();
function colorMap(mode: Scalar) {
  if (!maps.has(mode)) maps.set(mode, makeColorMap(mode));
  return maps.get(mode)!;
}

// Interpolate pressure from fluid nodes only. Cache the stencil per vertex
// so that changing the field never requires another mesh search.
function pressureMap(g: T.BufferGeometry, flow: Flow) {
  const p = g.getAttribute('position');
  const { nx, ny, nz, k } = flow.d;
  const colors = new T.BufferAttribute(new Float32Array(3 * p.count), 3);
  const address = new Int32Array(p.count * 8),
    weights = new Float32Array(p.count * 8);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * k + (nx - 1) / 2,
      y = p.getY(i) * k + (ny - 1) / 2,
      z = p.getZ(i) * k + (nz - 1) / 2;
    const a = Math.floor(x),
      b = Math.floor(y),
      c = Math.floor(z);
    let total = 0;
    for (let j = 0; j < 8; j++) {
      const X = a + (j & 1),
        Y = b + ((j >> 1) & 1),
        Z = c + (j >> 2);
      const h = X + nx * (Y + ny * Z);
      if (flow.frame.mask[h]) continue;
      const weight = (1 - Math.abs(X - x)) * (1 - Math.abs(Y - y)) * (1 - Math.abs(Z - z));
      address[8 * i + j] = 4 * h + 3;
      weights[8 * i + j] = weight;
      total += weight;
    }
    if (total > 0) for (let j = 0; j < 8; j++) weights[8 * i + j] /= total;
  }
  g.setAttribute('color', colors);
  const rgb = colorMap('pressure');
  return (next: Flow) => {
    const f = next.frame.field,
      denom = 1.5 * next.c.speed ** 2;
    for (let i = 0; i < p.count; i++) {
      let v = 0;
      for (let j = i * 8; j < i * 8 + 8; j++) v += weights[j] * (f[address[j]] - 1);
      const c = rgb(v / denom);
      colors.setXYZ(i, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
  };
}

// Integrate the instantaneous vector field with midpoint RK2 and render one
// batched ribbon mesh. Pulse spacing follows travel time along each line.
function streamlines(d: Flow['d'], rows: number) {
  const { nx, ny, nz, k } = d;
  const cols = rows * 2 + 1,
    cap = Math.ceil(nx * 2.3);
  const max = rows * cols * cap;
  const pos = new Float32Array(max * 6),
    dir = new Float32Array(max * 6),
    color = new Float32Array(max * 6);
  const phase = new Float32Array(max * 2),
    sides = new Float32Array(max * 2);
  const index = new Uint32Array(max * 6);
  const g = new T.BufferGeometry();
  for (const [key, data, size] of [
    ['position', pos, 3],
    ['tangentV', dir, 3],
    ['tint', color, 3],
    ['phase', phase, 1],
    ['sideV', sides, 1],
  ] as const)
    g.setAttribute(key, new T.BufferAttribute(data, size));
  g.setIndex(new T.BufferAttribute(index, 1));
  const mat = new T.ShaderMaterial({
    uniforms: { time: { value: 0 }, thickness: { value: 0.14 } },
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    vertexShader: `
      uniform float thickness;
      attribute vec3 tangentV,tint;
      attribute float phase,sideV;
      varying vec3 hue;
      varying float t,edge,fade;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        vec2 d=(modelViewMatrix*vec4(tangentV,0.)).xy;
        p.xy+=vec2(-d.y,d.x)/max(length(d),.0001)*sideV*thickness;
        gl_Position=projectionMatrix*p;
        hue=tint; t=phase; edge=sideV;
        fade=smoothstep(0.,15.,44.-abs(position.x));
      }`,
    fragmentShader: `
      uniform float time;
      varying vec3 hue;
      varying float t,edge,fade;
      void main(){
        float pulse=pow(fract((t-time)/13.),9.);
        float a=(.21+.77*pulse)*fade*(1.-smoothstep(.24,1.,abs(edge)));
        gl_FragColor=vec4(hue+vec3(.35)*pulse,a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(g, mat);
  mesh.frustumCulled = false;
  const update = (flow: Flow, opts: Layers) => {
    let vertex = 0,
      ix = 0;
    const rgb = colorMap(opts.scalar);
    const vel: Vec = [0, 0, 0];
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        let x = 0.2,
          y = (ny - 1) * (0.26 + (0.48 * row) / (rows - 1)),
          z = (nz - 1) * (0.07 + (0.86 * col) / (cols - 1));
        let travel = (row * 5.7 + col * 3.91) % 13;
        const start = vertex;
        for (let j = 0; j < cap; j++) {
          if (!flow.velocity(x, y, z, vel)) break;
          const v = Math.sqrt(vel[0] ** 2 + vel[1] ** 2 + vel[2] ** 2);
          if (v < 0.002) break;
          const dt = 0.68 / v;
          if (!flow.velocity(x + 0.5 * dt * vel[0], y + 0.5 * dt * vel[1], z + 0.5 * dt * vel[2], vel))
            break;
          const cell = Math.round(x) + nx * (Math.round(y) + ny * Math.round(z));
          const c = rgb(opts.scalar === 'speed' ? v / flow.c.speed : flow.sample(cell, opts.scalar));
          for (let side = -1; side <= 1; side += 2) {
            const n = 3 * vertex;
            pos[n] = (x - (nx - 1) * 0.5) / k;
            pos[n + 1] = (y - (ny - 1) * 0.5) / k;
            pos[n + 2] = (z - (nz - 1) * 0.5) / k;
            dir[n] = vel[0];
            dir[n + 1] = vel[1];
            dir[n + 2] = vel[2];
            color[n] = c.r;
            color[n + 1] = c.g;
            color[n + 2] = c.b;
            sides[vertex] = side;
            phase[vertex] = travel;
            vertex++;
          }
          if (vertex - start > 2) {
            const a = vertex - 4;
            index[ix++] = a;
            index[ix++] = a + 1;
            index[ix++] = a + 2;
            index[ix++] = a + 2;
            index[ix++] = a + 1;
            index[ix++] = a + 3;
          }
          x += dt * vel[0];
          y += dt * vel[1];
          z += dt * vel[2];
          travel += (dt * flow.c.speed) / k;
        }
      }
    for (const attr of [...Object.values(g.attributes), g.index!]) {
      attr.needsUpdate = true;
    }
    g.setDrawRange(0, ix);
    mat.uniforms.time.value = (flow.frame.reading.step * flow.c.speed) / k;
  };
  return { mesh, update };
}

function makePlane(flow: Flow, opts: Layers, baseline?: Flow) {
  const { width, height, idx, center } = flow.slice(opts.axis, opts.fraction);
  const rgb = colorMap(baseline ? 'swirl' : opts.scalar);
  const pixels = new Uint8Array(width * height * 4);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const cell = idx(i, j),
        p = 4 * (j * width + i);
      if (flow.frame.mask[cell]) continue;
      const delta = baseline ? difference(baseline, flow, cell, opts.scalar) : null;
      if (baseline && delta === null) continue;
      const c = rgb(
        delta === null ? flow.sample(cell, opts.scalar) : delta / differenceRanges[opts.scalar],
      );
      pixels[p] = 255 * c.r;
      pixels[p + 1] = 255 * c.g;
      pixels[p + 2] = 255 * c.b;
      pixels[p + 3] = 210;
    }
  const texture = new T.DataTexture(pixels, width, height);
  texture.minFilter = texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  const plane = new T.Mesh(
    new T.PlaneGeometry(width / flow.d.k, height / flow.d.k),
    new T.MeshBasicMaterial({
      map: texture,
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
      forceSinglePass: true,
    }),
  );
  plane.position.setComponent(opts.axis, center);
  if (opts.axis === 0) plane.rotation.y = Math.PI / 2;
  if (opts.axis === 1) plane.rotation.x = -Math.PI / 2;
  const outline = new T.LineSegments(
    new T.EdgesGeometry(plane.geometry),
    new T.LineBasicMaterial({ color: 0xc1f9ff }),
  );
  plane.add(outline);
  return plane;
}

function blocks(flow: Flow, mat: T.Material) {
  const { nx, ny, k } = flow.d;
  const mesh = new T.InstancedMesh(
    new T.BoxGeometry(1 / k, 1 / k, 1 / k),
    mat,
    flow.frame.mask.reduce((sum, v) => sum + v, 0),
  );
  let j = 0;
  const m = new T.Matrix4();
  flow.frame.mask.forEach((v, i) => {
    if (v)
      mesh.setMatrixAt(
        j++,
        m.makeTranslation(
          ((i % nx) + 0.5) / k - 44,
          ((Math.floor(i / nx) % ny) + 0.5) / k - 18,
          (Math.floor(i / (nx * ny)) + 0.5) / k - 30,
        ),
      );
  });
  return mesh;
}

export type ComparisonView = 'wipe' | 'delta' | 'candidate';

function surfaceMesh(flow: Flow, opts: Layers) {
  const isQ = opts.surface === 'vortices';
  const { vertices, faces } = isQ
    ? contour(flow, 'vortices', opts.vortices)
    : contour(flow, 'wake', opts.wake);
  if (!faces.length) return;
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(vertices, 3));
  geometry.setIndex(new T.BufferAttribute(faces, 1));
  geometry.computeVertexNormals();
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { tint: { value: new T.Color(isQ ? 0xff8b40 : 0x28cafe) } },
    vertexShader: `
    varying vec3 n;
    void main(){
      n=normalMatrix*normal;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader: `
    varying vec3 n;
    uniform vec3 tint;
    void main(){
      vec3 N=normalize(n);
      float rim=pow(1.-abs(N.z),2.);
      float light=abs(dot(N,normalize(vec3(-.4,.8,.25))));
      gl_FragColor=vec4(tint*(.38+.72*light)+vec3(.42)*rim,.18+.49*rim);
      #include <colorspace_fragment>
    }`,
  });
  return new T.Mesh(geometry, material);
}
class FlowLayer {
  readonly root = new T.Group();
  plane?: T.Mesh;
  private current?: Setup;
  private voxel = false;
  private model = new T.Group();
  private field = new T.Group();
  private ribbons?: ReturnType<typeof streamlines>;
  private ribbonKey = '';
  private pressure?: ReturnType<typeof pressureMap>;
  private painted = false;

  constructor() {
    this.root.add(this.model, this.field);
  }
  lineWidth(w: number) {
    if (this.ribbons) this.ribbons.mesh.material.uniforms.thickness.value = w < 650 ? 0.23 : 0.14;
  }
  update(c: Setup, flow: Flow | undefined, opts: Layers, baseline?: Flow) {
    const paint = !baseline && !!flow && opts.scalar === 'pressure' && !opts.voxels;
    if (
      this.current !== c ||
      this.voxel !== opts.voxels ||
      this.painted !== paint ||
      (!this.model.children.length && flow && c.body !== 'empty')
    ) {
      this.painted = paint;
      this.pressure = undefined;
      dispose(this.model);
      this.current = c;
      this.voxel = opts.voxels;
      if (c.body !== 'empty') {
        const mat = paint
          ? new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
          : new T.MeshStandardMaterial({
              color: 0xe4ecf8,
              metalness: 0.32,
              roughness: 0.37,
              side: T.DoubleSide,
            });
        if (opts.voxels && flow) this.model.add(blocks(flow, mat));
        else if (!opts.voxels) {
          const g = skin(c);
          if (flow && paint) this.pressure = pressureMap(g, flow);
          this.model.add(new T.Mesh(g, mat));
        }
      }
    }
    this.model.visible = opts.body;

    dispose(this.field);

    this.plane = undefined;
    if (this.ribbons) this.ribbons.mesh.visible = !!flow && opts.lines;
    if (flow) {
      if (opts.body) this.pressure?.(flow);
      if (opts.lines) {
        const key = c.grid + opts.density;
        if (!this.ribbons || key !== this.ribbonKey) {
          if (this.ribbons) {
            this.root.remove(this.ribbons.mesh);
            dispose(this.ribbons.mesh);
          }
          this.ribbonKey = key;
          this.ribbons = streamlines(flow.d, opts.density);
          this.root.add(this.ribbons.mesh);
        }
        this.ribbons.update(flow, opts);
      }
      if (opts.slice) {
        this.plane = makePlane(flow, opts, baseline);
        this.field.add(this.plane);
      }
      if (opts.surface !== 'off') {
        const mesh = surfaceMesh(flow, opts);
        if (mesh) this.field.add(mesh);
      }
    }
  }
}

export class TunnelScene {
  private renderer: T.WebGLRenderer;
  private world = new T.Scene();
  private camera = new T.OrthographicCamera(-60, 60, 40, -40, 0.1, 500);
  private controls: OrbitControls;
  private candidate = new FlowLayer();
  private baseline?: FlowLayer;
  private split = 0.5;

  private axes: SVGElement[];
  private cage = new T.Group();
  private observer: ResizeObserver;
  private plane?: T.Mesh;
  private pointer?: number[];
  private marker = new T.Mesh(
    new T.SphereGeometry(0.51, 16, 10),
    new T.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }),
  );
  private canvas: HTMLCanvasElement;
  private pick: (point: [number, number] | null) => void;
  constructor(canvas: HTMLCanvasElement, pick: (point: [number, number] | null) => void) {
    this.canvas = canvas;
    this.pick = pick;
    this.axes = Array.from(canvas.parentElement!.querySelectorAll('.axes3 g'));
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.minZoom = 0.6;
    this.controls.maxZoom = 10;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', this.draw);
    const sun = new T.DirectionalLight(0xfff3db, 2.2);
    sun.position.set(-25, 45, 20);
    const rim = new T.DirectionalLight(0x82cbff, 3.2);
    rim.position.set(10, 12, -40);
    this.marker.visible = false;
    this.marker.renderOrder = 10;
    this.world.add(
      this.candidate.root,
      this.cage,
      this.marker,
      sun,
      rim,
      new T.HemisphereLight(0xdbeaff, 0x375568, 1.35),
    );
    const grid = new T.GridHelper(100, 20, 0x436079, 0x38546b);
    grid.scale.set(0.88, 1, 0.6);
    grid.position.y = -18;
    grid.material.transparent = true;
    grid.material.opacity = 0.48;
    const edges = new T.LineSegments(
      new T.EdgesGeometry(new T.BoxGeometry(88, 36, 60)),
      new T.LineBasicMaterial({ color: 0x6586a1, transparent: true, opacity: 0.31 }),
    );
    this.cage.add(edges, grid);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
    this.view('Orbit');
    this.resize();
    canvas.addEventListener('pointerdown', this.down);
    canvas.addEventListener('pointerup', this.up);
  }
  private down = (e: PointerEvent) => {
    this.pointer = [e.clientX, e.clientY];
  };
  private up = (e: PointerEvent) => {
    if (
      !this.plane ||
      !this.pointer ||
      Math.hypot(e.clientX - this.pointer[0], e.clientY - this.pointer[1]) > 4
    )
      return;
    const r = this.canvas.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2((2 * (e.clientX - r.left)) / r.width - 1, 1 - (2 * (e.clientY - r.top)) / r.height),
      this.camera,
    );
    const uv = ray.intersectObject(this.plane, false)[0]?.uv;
    this.pick(uv ? [uv.x, uv.y] : null);
  };
  private resize = () => {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setSize(w, h, false);
    const half = Math.max(36, (54 * h) / w);
    Object.assign(this.camera, { top: half, bottom: -half, left: (-half * w) / h, right: (half * w) / h });
    this.camera.updateProjectionMatrix();
    this.draw();
  };
  view(key: View) {
    this.camera.position.set(...cameras[key]).multiplyScalar(130);
    this.camera.zoom = key === 'Orbit' ? 1.09 : 1;
    this.controls.target.set(0, 0, 0);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.draw();
  }
  private draw = () => {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    this.candidate.lineWidth(w);
    if (this.baseline) {
      this.baseline.lineWidth(w);
      const x = Math.round(w * this.split);
      this.renderer.setScissorTest(true);
      this.baseline.root.visible = true;
      this.candidate.root.visible = false;
      this.renderer.setScissor(0, 0, x, h);
      this.renderer.render(this.world, this.camera);
      this.baseline.root.visible = false;
      this.candidate.root.visible = true;
      this.renderer.setScissor(x, 0, w - x, h);
      this.renderer.render(this.world, this.camera);
      this.renderer.setScissorTest(false);
    } else this.renderer.render(this.world, this.camera);
    const e = this.camera.matrixWorldInverse.elements;
    this.axes.forEach((axis, i) => {
      const x = e[4 * i],
        y = -e[4 * i + 1];
      axis.firstElementChild!.setAttribute('x2', String(24 * x));
      axis.firstElementChild!.setAttribute('y2', String(24 * y));
      axis.lastElementChild!.setAttribute('x', String(33 * x));
      axis.lastElementChild!.setAttribute('y', String(33 * y));
    });
  };
  wipe(fraction: number) {
    this.split = fraction;
    this.draw();
  }
  update(
    c: Setup,
    flow: Flow | undefined,
    opts: Layers,
    point: [number, number] | null,
    baseline: Flow | undefined,
    mode: ComparisonView,
  ) {
    this.cage.visible = opts.grid;
    if (baseline && mode === 'wipe') {
      if (!this.baseline) {
        this.baseline = new FlowLayer();
        this.world.add(this.baseline.root);
      }
      this.baseline.update(baseline.c, baseline, opts);
    } else if (this.baseline) {
      this.world.remove(this.baseline.root);
      dispose(this.baseline.root);
      this.baseline = undefined;
    }
    this.candidate.update(c, flow, opts, mode === 'delta' ? baseline : undefined);
    this.marker.visible = false;
    this.plane = this.candidate.plane;
    if (flow && this.plane && point) {
      const { width, height } = flow.slice(opts.axis, opts.fraction);
      this.marker.visible = true;
      this.marker.position.set(
        ((point[0] - 0.5) * width) / flow.d.k,
        ((point[1] - 0.5) * height) / flow.d.k,
        0,
      );
      this.plane.localToWorld(this.marker.position);
    }
    this.draw();
  }
  destroy() {
    this.canvas.removeEventListener('pointerdown', this.down);
    this.canvas.removeEventListener('pointerup', this.up);
    this.observer.disconnect();
    this.controls.dispose();
    dispose(this.world);
    this.renderer.dispose();
  }
}
