// The wall's drawing: one call for every thing on it, so that fifty thousand cost what fifty do. Each
// is a rectangle in its own color, over which its small picture comes when it is there. The canvas
// draws when it is asked to and is otherwise at rest.
import { FLIGHT, flown, IN_FLIGHT } from "./flight.ts";
import type { Box, Wall } from "./layout.ts";
import { cellOf, type Sheets } from "./sheets.ts";

/** How long a picture takes to come over its color, in seconds. */
const COMES_IN = 0.24;
/** How long what a search did not find takes to fall back, in seconds, and how much of it stays. */
const FALLS_BACK = 0.22;
export const FAINT = 0.1;

export interface Look {
  /** A point of the wall is drawn at `x * k + dx`, `y * k + dy`. */
  k: number;
  dx: number;
  dy: number;
  /** How much of the wall shows, 0 to 1. */
  shows: number;
}

/** Things on their way to their cards, over the wall: where each is now, in the canvas's points. */
export interface Flying {
  things: readonly number[];
  /** x, y, w, h of each. */
  places: Float32Array;
  /** Their corner now. */
  radius: number;
}

export const AT_REST: Look = { k: 1, dx: 0, dy: 0, shows: 1 };

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 place;
layout(location=1) in vec4 color;
layout(location=2) in vec4 state;
layout(location=3) in float which;
layout(location=4) in vec4 before;
uniform vec2 room;
uniform vec3 look;
uniform vec2 pack;
uniform float now;
uniform float bend;
uniform float turn;
// How far the way from one order to another is gone, 1 at its end; what it goes through, and whether
// it began in the air.
uniform float gone;
uniform vec2 box;
uniform bool inAir;
out vec2 at;
out vec2 cell;
flat out vec3 tile;
flat out vec4 own;
flat out float come;
flat out float lit;
flat out vec2 half_;
flat out float curve;
${IN_FLIGHT}
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec4 stands = gone < 1. ? inFlight(before, place, box, gone, inAir) : place;
  vec2 size = stands.zw * look.x;
  vec2 p = stands.xy * look.x + look.yz + corner * size;
  gl_Position = vec4(p.x / room.x * 2. - 1., 1. - p.y / room.y * 2., 0., 1.);
  float on = mod(which, pack.x * pack.x);
  tile = vec3(mod(on, pack.x), floor(on / pack.x), floor(which / (pack.x * pack.x)));
  cell = corner;
  at = (corner - .5) * size;
  half_ = size * .5;
  curve = min(bend * look.x, min(half_.x, half_.y));
  own = color;
  // Its place keeps its color while a card stands for it.
  come = state.x < 0. || state.w > 0. ? 0. : clamp((now - state.x) / ${COMES_IN}, 0., 1.);
  lit = mix(state.y, state.z, turn);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision mediump sampler2DArray;
uniform sampler2DArray pictures;
uniform vec2 pack;
uniform float shows;
uniform float density;
in vec2 at;
in vec2 cell;
flat in vec3 tile;
flat in vec4 own;
flat in float come;
flat in float lit;
flat in vec2 half_;
flat in float curve;
out vec4 drawn;
void main() {
  // Half a pixel in from the cell's edge: the neighbor's picture never shines in.
  float edge = .5 / pack.y;
  vec2 uv = (tile.xy + clamp(cell, edge, 1. - edge)) / pack.x;
  vec3 c = own.rgb;
  if (come > 0.) c = mix(c, texture(pictures, vec3(uv, tile.z)).rgb, come);
  float a = shows * mix(${FAINT}, 1., lit);
  if (curve > .25) {
    vec2 q = abs(at) - half_ + curve;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - curve;
    a *= clamp(.5 - d * density, 0., 1.);
  }
  drawn = vec4(c * a, a);
}`;

/**
 * What the drawing knows of each thing: since when its picture is there, below 0 while it is not; how
 * lit it was and is, as a search goes on; and whether a card stands for it.
 */
const STATE = 4;
const [SINCE, WAS, IS, AWAY] = [0, 1, 2, 3];
/** The buffer of the places everything flies from. */
const FROM = 8;

export class WallDrawing {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};
  /** The wall's own: places, colors, states, and which cell each has. Then the same for what flies. */
  private readonly buffers: WebGLBuffer[] = [];
  private texture: WebGLTexture | null = null;
  private sheets: Sheets | null = null;
  private states = new Float32Array(0);
  private colors = new Uint8Array(0);
  private cells = new Float32Array(0);
  /** Since when each cell has its picture, below 0 while it has none. */
  private since = new Float32Array(0);
  /** How many cells have one, which the canvas says too (`data-pictures`): it is seen from outside. */
  private came = 0;
  private count = 0;
  private radius = 0;
  /** When what is lit last changed. */
  private turned = Number.NEGATIVE_INFINITY;
  /** The way from one order to another, while it is gone: `t` from 0 to 1, and when it last moved. */
  private flight: {
    from: Float32Array;
    to: Float32Array;
    box: Box;
    inAir: boolean;
    t: number;
    /** How many times as fast as others. */
    fast: number;
    last: number;
    took: number;
    landed(): void;
  } | null = null;
  /** Until when a picture is still coming in, in seconds. */
  private busyUntil = 0;
  private readonly t0 = performance.now();

  /** Null where the web view gives no such canvas: the host keeps to its grid. */
  static on(canvas: HTMLCanvasElement): WallDrawing | null {
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
    });
    return gl ? new WallDrawing(canvas, gl) : null;
  }

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
  ) {
    this.gl = gl;
    const program = gl.createProgram() as WebGLProgram;
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(kind) as WebGLShader;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(`the wall cannot be drawn: ${gl.getProgramInfoLog(program)}`);
    this.program = program;
    for (const name of [
      "room",
      "look",
      "pack",
      "now",
      "bend",
      "shows",
      "turn",
      "density",
      "gone",
      "box",
      "inAir",
    ])
      this.uniforms[name] = gl.getUniformLocation(program, name);
    for (let i = 0; i < 9; i++) this.buffers.push(gl.createBuffer() as WebGLBuffer);
  }

  private get now(): number {
    return (performance.now() - this.t0) / 1000;
  }

  private fill(index: number, data: ArrayBufferView, usage: number): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[index] as WebGLBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data as ArrayBufferView<ArrayBuffer>, usage);
  }

  /**
   * The things in their places and colors (red, green, blue, 255), each with the cell its picture has
   * or will have. On the same `sheets` as before, the pictures that are there stay, but not those in
   * the cells `gone`, whose things have gone: hidden or deleted, they are not kept here either. `lit`
   * is what a search found, null without one.
   */
  lay(
    wall: Pick<Wall, "count" | "rects">,
    colors: Uint8Array<ArrayBuffer>,
    cells: Float32Array<ArrayBuffer>,
    sheets: Sheets,
    radius: number,
    lit: ReadonlySet<number> | null,
    gone: readonly number[],
  ): void {
    const { gl } = this;
    this.count = wall.count;
    this.radius = radius;
    this.colors = colors;
    this.cells = cells;
    this.fill(0, wall.rects, gl.STATIC_DRAW);
    this.fill(1, colors, gl.STATIC_DRAW);
    this.fill(3, cells, gl.STATIC_DRAW);
    if (this.sheets !== sheets) this.make(sheets);
    else for (const cell of gone) this.wipe(cell, sheets);
    this.canvas.dataset.pictures = String(this.came);
    this.states = new Float32Array(wall.count * STATE);
    for (let i = 0; i < wall.count; i++) {
      this.states[i * STATE + SINCE] = this.since[cells[i] as number] as number;
      this.states.fill(!lit || lit.has(i) ? 1 : 0, i * STATE + WAS, i * STATE + AWAY);
    }
    this.turned = Number.NEGATIVE_INFINITY;
    this.fill(2, this.states, gl.DYNAMIC_DRAW);
  }

  // ---- from one order to another

  /**
   * Everything flies to where it was just laid, from the places it had: x, y, w, h of each. `inAir`
   * where those are places on a way that is not over. `landed` is called once all are there. `fast`:
   * so many times as fast as from one order to another.
   */
  fly(
    from: Float32Array<ArrayBuffer>,
    wall: Pick<Wall, "rects" | "box">,
    inAir: boolean,
    landed: () => void,
    fast = 1,
  ): void {
    this.flight?.landed();
    this.fill(FROM, from, this.gl.STATIC_DRAW);
    const { rects: to, box } = wall;
    // Seen from outside, as the pictures that came are.
    this.canvas.dataset.flies = "";
    this.flight = { from, to, box, inAir, t: 0, fast, last: 0, took: 0, landed };
  }

  /** Where everything is now, while it flies; null while it stands. */
  get inTheAir(): Float32Array | null {
    const { flight } = this;
    return flight && flown(flight.from, flight.to, flight.box, flight.t, flight.inAir);
  }

  /** They come down several times as fast: somebody wants to go on. */
  hurry(): void {
    if (this.flight) this.flight.fast = 4;
  }

  /** Everything is where it goes, at once. */
  land(): void {
    const { flight } = this;
    this.flight = null;
    delete this.canvas.dataset.flies;
    flight?.landed();
  }

  /** One frame on its way. One that comes late moves it by one that did not, so it never jumps. */
  private onward(now: number): number {
    const { flight } = this;
    if (!flight) return 1;
    const took = flight.last ? Math.max(0.001, now - flight.last) : 1 / 60;
    flight.t += (Math.min(took, Math.max(0.034, flight.took)) * flight.fast) / FLIGHT;
    [flight.last, flight.took] = [now, took];
    if (flight.t < 1) return flight.t;
    this.land();
    return 1;
  }

  /** A cell has no picture any more. */
  private empty(cell: number): void {
    if ((this.since[cell] as number) >= 0) this.came--;
    this.since[cell] = -1;
  }

  /** Nor are its pixels there. */
  private wipe(cell: number, sheets: Sheets): void {
    const { gl } = this;
    const { sheet, x, y } = cellOf(sheets, cell);
    const size = sheets.cell;
    const none = new Uint8Array(size * size * 4);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    const at = [gl.TEXTURE_2D_ARRAY, 0, x, y, sheet, size, size, 1] as const;
    gl.texSubImage3D(...at, gl.RGBA, gl.UNSIGNED_BYTE, none);
    this.empty(cell);
  }

  /** Room for the pictures, with none in it. */
  private make(sheets: Sheets): void {
    const { gl } = this;
    if (this.texture) gl.deleteTexture(this.texture);
    this.sheets = sheets;
    this.since = new Float32Array(sheets.sheets * sheets.along ** 2).fill(-1);
    this.came = 0;
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, sheets.side, sheets.side, sheets.sheets);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, name, value);
  }

  /**
   * The pictures of a run of things, side by side as their cells are. Those in `there` come in now;
   * the others keep their color, or have it again.
   */
  bring(run: readonly number[], picture: TexImageSource, there: readonly boolean[]): void {
    const { gl, sheets } = this;
    const first = run[0];
    if (!sheets || !this.texture || first === undefined) return;
    const { sheet, x, y } = cellOf(sheets, this.cells[first] as number);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    const { width, height } = picture as { width: number; height: number };
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      x,
      y,
      sheet,
      width,
      height,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      picture,
    );
    const now = this.now;
    run.forEach((i, k) => {
      const cell = this.cells[i] as number;
      this.empty(cell);
      if (there[k]) {
        this.came++;
        this.since[cell] = now;
      }
      this.states[i * STATE + SINCE] = this.since[cell] as number;
    });
    this.canvas.dataset.pictures = String(this.came);
    this.tell(run);
    this.busyUntil = Math.max(this.busyUntil, now + COMES_IN + 0.02);
  }

  /** What a search found stays, and the rest falls back; null for no search. */
  light(lit: ReadonlySet<number> | null): void {
    const { states } = this;
    const turn = this.turn(this.now);
    for (let i = 0; i < this.count * STATE; i += STATE) {
      const was = states[i + WAS] as number;
      states[i + WAS] = was + ((states[i + IS] as number) - was) * turn;
      states[i + IS] = !lit || lit.has(i / STATE) ? 1 : 0;
    }
    this.turned = this.now;
    this.fill(2, this.states, this.gl.DYNAMIC_DRAW);
  }

  /** How far the lights have turned, 0 to 1. */
  private turn(now: number): number {
    const t = Math.min(1, Math.max(0, (now - this.turned) / FALLS_BACK));
    return 1 - (1 - t) ** 3;
  }

  /** Cards stand for these things: their places on the wall keep their color alone. */
  away(things: readonly number[], away: boolean): void {
    for (const i of things) this.states[i * STATE + AWAY] = away ? 1 : 0;
    this.tell(things);
  }

  private tell(things: readonly number[]): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[2] as WebGLBuffer);
    if (things.length > 512) gl.bufferData(gl.ARRAY_BUFFER, this.states, gl.DYNAMIC_DRAW);
    else
      for (const i of things)
        gl.bufferSubData(
          gl.ARRAY_BUFFER,
          i * STATE * 4,
          this.states.subarray(i * STATE, (i + 1) * STATE),
        );
  }

  /** Draws one frame; true while something on it is still changing, and another is wanted. */
  draw(
    look: Look,
    room: { w: number; h: number },
    density: number,
    flying: Flying | null = null,
  ): boolean {
    const { gl, canvas, uniforms: u, sheets } = this;
    if (gl.isContextLost()) return false;
    const [w, h] = [Math.round(room.w * density), Math.round(room.h * density)];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.count === 0 || !sheets) return false;
    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's own name for it, not a React hook.
    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    const now = this.now;
    gl.uniform2f(u.room as WebGLUniformLocation, room.w, room.h);
    gl.uniform2f(u.pack as WebGLUniformLocation, sheets.along, sheets.cell);
    gl.uniform1f(u.now as WebGLUniformLocation, now);
    gl.uniform1f(u.density as WebGLUniformLocation, density);
    const turn = this.turn(now);
    gl.uniform1f(u.turn as WebGLUniformLocation, turn);
    const gone = this.onward(now);
    if (gone < 1 && this.flight) {
      const { box, inAir } = this.flight;
      gl.uniform2f(u.box as WebGLUniformLocation, box.w, box.h);
      gl.uniform1i(u.inAir as WebGLUniformLocation, inAir ? 1 : 0);
    }
    gl.uniform1f(u.gone as WebGLUniformLocation, gone);
    if (look.shows > 0) this.things(0, this.count, look, this.radius, gone < 1);
    gl.uniform1f(u.gone as WebGLUniformLocation, 1);
    if (flying && flying.things.length > 0) {
      this.lift(flying);
      this.things(4, flying.things.length, { ...AT_REST }, flying.radius);
    }
    return now < this.busyUntil || turn < 1 || gone < 1;
  }

  /** What flies, in buffers of its own: a few dozen, written anew for every frame. */
  private lift({ things, places }: Flying): void {
    const { gl } = this;
    const colors = new Uint8Array(things.length * 4);
    // Lit, whatever a search has found meanwhile.
    const states = new Float32Array(things.length * STATE).fill(1);
    things.forEach((i, k) => {
      colors.set(this.colors.subarray(i * 4, i * 4 + 4), k * 4);
      states[k * STATE + SINCE] = this.states[i * STATE + SINCE] as number;
      states[k * STATE + AWAY] = 0;
    });
    this.fill(4, places, gl.DYNAMIC_DRAW);
    this.fill(5, colors, gl.DYNAMIC_DRAW);
    this.fill(6, states, gl.DYNAMIC_DRAW);
    this.fill(
      7,
      Float32Array.from(things, (i) => this.cells[i] as number),
      gl.DYNAMIC_DRAW,
    );
  }

  /** Draws `count` things from the four buffers that begin at `from`. */
  private things(from: number, count: number, look: Look, radius: number, flies = false): void {
    const { gl, uniforms: u } = this;
    const parts = [
      [4, gl.FLOAT, false],
      [4, gl.UNSIGNED_BYTE, true],
      [STATE, gl.FLOAT, false],
      [1, gl.FLOAT, false],
    ] as const;
    parts.forEach(([size, type, share], i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[from + i] as WebGLBuffer);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, type, share, 0, 0);
      gl.vertexAttribDivisor(i, 1);
    });
    if (flies) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[FROM] as WebGLBuffer);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(4, 1);
    } else gl.disableVertexAttribArray(4);
    gl.uniform3f(u.look as WebGLUniformLocation, look.k, look.dx, look.dy);
    gl.uniform1f(u.bend as WebGLUniformLocation, radius);
    gl.uniform1f(u.shows as WebGLUniformLocation, look.shows);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  dispose(): void {
    this.land();
    // The memory goes at once, not when the canvas is collected.
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
