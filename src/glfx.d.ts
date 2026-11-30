declare module 'glfx' {
  interface Texture { destroy(): void }
  interface FilterCanvas extends HTMLCanvasElement {
    texture(source: HTMLCanvasElement): Texture;
    draw(texture: Texture): FilterCanvas;
    colorHalftone(x: number, y: number, angle: number, size: number): FilterCanvas;
    ink(strength: number): FilterCanvas;
    update(): FilterCanvas;
  }
  const fx: { canvas(): FilterCanvas };
  export default fx;
}
