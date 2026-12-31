import * as THREE from '../vendor/three/three.module.js';
import { verticalFov } from './geometry.js';

// 几何模块的 (x, y) 对应 Three.js 的 (x, 高度, -y)，左右方向保持不变。
const toWorld = (p, height = 0) => new THREE.Vector3(p.x, height, -p.y);

const COLORS = {
  background: 0x15181c, cloth: 0x1f7a5c, rail: 0x5a3a24, pocket: 0x050505,
  cue: 0xf6f1e3, object: 0xd9432f, ghost: 0xffffff, mark: 0xd4007f, sight: 0xffe600,
};

export function createScene(canvas, config) {
  const { length, width } = config.table;
  const r = config.ballDiameter / 2;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(1); // 画布像素在 resize() 里直接按物理像素设置
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 2, 10, 8000);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x446655, 2));
  const lamp = new THREE.DirectionalLight(0xffffff, 1.8);
  lamp.position.set(length / 2 + 400, 1500, -width / 2 + 300);
  lamp.target.position.set(length / 2, 0, -width / 2);
  scene.add(lamp, lamp.target);

  const cloth = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width),
    new THREE.MeshLambertMaterial({ color: COLORS.cloth }),
  );
  cloth.rotation.x = -Math.PI / 2;
  cloth.position.set(length / 2, 0, -width / 2);
  scene.add(cloth);

  const railMaterial = new THREE.MeshLambertMaterial({ color: COLORS.rail });
  const T = 100, H = 37;
  for (const [w, d, x, y] of [
    [length + 2 * T, T, length / 2, -T / 2],
    [length + 2 * T, T, length / 2, width + T / 2],
    [T, width, -T / 2, width / 2],
    [T, width, length + T / 2, width / 2],
  ]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), railMaterial);
    rail.position.set(x, H / 2, -y);
    scene.add(rail);
  }

  const pocket = new THREE.Mesh(
    new THREE.CircleGeometry(config.pocket.cornerWidth / 2, 48),
    new THREE.MeshBasicMaterial({ color: COLORS.pocket }),
  );
  pocket.rotation.x = -Math.PI / 2;
  scene.add(pocket);

  const sphere = new THREE.SphereGeometry(r, 96, 64);
  const ball = (color) => {
    const mesh = new THREE.Mesh(sphere, new THREE.MeshLambertMaterial({ color }));
    scene.add(mesh);
    return mesh;
  };
  const cue = ball(COLORS.cue);
  const object = ball(COLORS.object);
  const ghost = ball(COLORS.ghost);
  Object.assign(ghost.material, { transparent: true, opacity: 0.4, depthWrite: false });

  // 假想球中心标记：白点 + 0.5 毫米宽的竖线。始终朝向镜头，不被球挡住。
  const mark = new THREE.Group();
  const flat = (geometry, color, order) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, depthTest: false, transparent: true,
    }));
    mesh.renderOrder = order;
    mark.add(mesh);
  };
  flat(new THREE.CircleGeometry(4, 48), 0xffffff, 10);
  flat(new THREE.PlaneGeometry(0.5, 36), COLORS.mark, 11);
  scene.add(mark);

  const sight = new THREE.Color(COLORS.sight);
  const background = new THREE.Color(COLORS.background);
  let view = config.views.stand;

  return {
    setLayout(layout) {
      cue.position.copy(toWorld(layout.cue, r));
      object.position.copy(toWorld(layout.object, r));
      ghost.position.copy(toWorld(layout.ghost, r));
      mark.position.copy(ghost.position);
      pocket.position.copy(toWorld(layout.pocket, 0.5));
    },

    setView(next) { view = next; },

    /** 按完整 devicePixelRatio 渲染；宽度取偶数，2 像素的瞄准线才能精确居中。 */
    resize(cssWidth, cssHeight, dpr) {
      const w = Math.max(2, 2 * Math.round((cssWidth * dpr) / 2));
      const h = Math.max(1, Math.round(cssHeight * dpr));
      renderer.setSize(w, h, false);
      camera.aspect = cssWidth / cssHeight;
    },

    bufferSize: () => `${canvas.width}×${canvas.height}`,

    render(layout, aimAngle) {
      const at = (d) => ({
        x: layout.cue.x + d * Math.cos(aimAngle),
        y: layout.cue.y + d * Math.sin(aimAngle),
      });
      camera.position.copy(toWorld(at(-view.back), view.height));
      camera.lookAt(toWorld(at(config.layout.cueToGhost), r));
      camera.fov = verticalFov(view.hfovDeg, camera.aspect);
      camera.updateProjectionMatrix();
      mark.quaternion.copy(camera.quaternion);

      renderer.setClearColor(background);
      renderer.render(scene, camera);

      // 瞄准线：直接在画布正中填 2 个物理像素宽的竖条。
      renderer.setScissorTest(true);
      renderer.setScissor(canvas.width / 2 - 1, 0, 2, canvas.height);
      renderer.setClearColor(sight);
      renderer.clear();
      renderer.setScissorTest(false);
    },
  };
}
