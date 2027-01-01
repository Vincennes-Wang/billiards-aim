import * as THREE from '../vendor/three/three.module.js';
import { dist, potLine } from './geometry.js';
import { cameraPose } from './camera.js';
import { aimOffset } from './course.js';

// 几何模块的 (x, y) 对应 Three.js 的 (x, 高度, -y)，左右方向保持不变。
const toWorld = (p, height = 0) => new THREE.Vector3(p.x, height, -p.y);

const COLORS = {
  background: 0x15181c, cloth: 0x1f7a5c, rail: 0x5a3a24, pocket: 0x050505,
  cue: 0xf6f1e3, object: 0xd9432f, ghost: 0xffffff, mark: 0xd4007f, sight: 0xffe600, yours: 0xffb000,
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

  // 库边在四个角袋处断开。袋口两端离台角 mouth 毫米。
  const railMaterial = new THREE.MeshLambertMaterial({ color: COLORS.rail });
  const T = 100, H = 37;
  const mouth = config.pocket.cornerWidth * Math.SQRT1_2;
  for (const [w, d, x, y] of [
    [length - 2 * mouth, T, length / 2, -T / 2],
    [length - 2 * mouth, T, length / 2, width + T / 2],
    [T, width - 2 * mouth, -T / 2, width / 2],
    [T, width - 2 * mouth, length + T / 2, width / 2],
  ]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(w, H, d), railMaterial);
    rail.position.set(x, H / 2, -y);
    scene.add(rail);
  }

  // 角袋：黑色底 + 只画内壁的圆筒 + 木色边圈。
  const black = new THREE.MeshBasicMaterial({ color: COLORS.pocket });
  const inner = new THREE.MeshBasicMaterial({ color: COLORS.pocket, side: THREE.BackSide });
  for (const x of [0, length]) for (const y of [0, width]) {
    const hole = new THREE.Mesh(new THREE.CircleGeometry(mouth, 48), black);
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(x, 0.5, -y);
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(mouth, mouth, H, 48, 1, true), inner);
    wall.position.set(x, H / 2, -y);
    // 边圈只画台面外的 270°，不盖住袋口。
    const start = { '0,0': 90, '1,0': 180, '0,1': 0, '1,1': 270 }[`${+(x > 0)},${+(y > 0)}`];
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(mouth, T, 48, 1, start * Math.PI / 180, 1.5 * Math.PI), railMaterial,
    );
    rim.rotation.x = -Math.PI / 2;
    rim.position.set(x, H - 0.5, -y);
    scene.add(hole, wall, rim);
  }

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

  // 影子：球正下方一块柔和的圆。用图片比实时阴影省电，也没有锯齿。
  const shadowPicture = document.createElement('canvas');
  shadowPicture.width = shadowPicture.height = 128;
  const brush = shadowPicture.getContext('2d');
  const fade = brush.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of [[0, 0.75], [0.35, 0.6], [0.65, 0.22], [1, 0]]) fade.addColorStop(at, `rgba(0,0,0,${alpha})`);
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 128, 128);
  const shadowTexture = new THREE.CanvasTexture(shadowPicture);
  const shadow = () => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2 * r, 3.2 * r),
      new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh);
    return mesh;
  };
  const cueShadow = shadow(), objectShadow = shadow();
  /** 放球和它的影子。drop 从 0 到 1：沉入袋中，影子消失。 */
  const place = (mesh, shade, p, drop = 0) => {
    mesh.position.copy(toWorld(p, r * (1 - 2 * drop)));
    shade.position.copy(toWorld(p, 0.4));
    shade.material.opacity = 1 - drop;
  };

  // 球杆：杆头在原点，杆身朝 +x，末端略抬高。
  const stick = new THREE.Group();
  const shaft = new THREE.Group();
  shaft.rotation.z = config.stick.liftDeg * Math.PI / 180;
  stick.add(shaft);
  const TIP = 6, BUTT = 14.5; // 半径
  const radiusAt = (x) => TIP + (BUTT - TIP) * x / config.stick.length;
  for (const [from, to, color] of [
    [0, 8, 0x3f6f9c], [8, 30, 0xf3efe4], [30, 800, 0xd9b36c], [800, config.stick.length, 0x4a2a1a],
  ]) {
    const part = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusAt(from), radiusAt(to), to - from, 32),
      new THREE.MeshLambertMaterial({ color }),
    );
    part.rotation.z = Math.PI / 2; // 圆柱的上端转到 -x，也就是杆头那边
    part.position.x = (from + to) / 2;
    shaft.add(part);
  }
  scene.add(stick);
  const placeStick = ({ cue: c }, aim, gap) => {
    stick.visible = gap !== null;
    if (gap === null) return;
    const back = r + gap;
    stick.position.copy(toWorld({ x: c.x - back * Math.cos(aim), y: c.y - back * Math.sin(aim) }, r));
    stick.rotation.y = aim + Math.PI;
  };

  // 练习答案：你的碰撞位置。
  const yours = ball(COLORS.yours);
  Object.assign(yours.material, { transparent: true, opacity: 0.45, depthWrite: false });

  // 球心标记：圆点 + 0.5 毫米宽的竖线。始终朝向镜头，不被球挡住。
  const centerMark = (dotColor, lineColor, order) => {
    const group = new THREE.Group();
    const flat = (geometry, color, renderOrder) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color, depthTest: false, transparent: true,
      }));
      mesh.renderOrder = renderOrder;
      group.add(mesh);
    };
    flat(new THREE.CircleGeometry(4, 48), dotColor, order);
    flat(new THREE.PlaneGeometry(0.5, 36), lineColor, order + 1);
    scene.add(group);
    return group;
  };
  const mark = centerMark(0xffffff, COLORS.mark, 10);
  const yourMark = centerMark(COLORS.yours, COLORS.yours, 12);

  // 台面上的路线：3 毫米宽的细条。
  const path = (color, height, onTop = false) => { // onTop：画在球前面，不被挡住
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.2, 3),
      new THREE.MeshBasicMaterial({ color, depthTest: !onTop, transparent: onTop }),
    );
    if (onTop) mesh.renderOrder = 5;
    scene.add(mesh);
    return (from, to) => {
      mesh.visible = Boolean(from);
      if (!from) return;
      const a = toWorld(from, height), b = toWorld(to, height);
      mesh.scale.x = Math.max(a.distanceTo(b), 0.01);
      mesh.position.copy(a).add(b).multiplyScalar(0.5);
      mesh.rotation.y = Math.atan2(to.y - from.y, to.x - from.x);
    };
  };
  const guide = path(0x9fe8ff, r); // 画在球心高度，看起来才会穿过两个球心
  const correctPath = path(0xffffff, 0.8);
  const yourPath = path(COLORS.yours, 1.2);
  const angleAim = path(COLORS.sight, 1.6); // 看角度用的两条线
  const anglePot = path(0x9fe8ff, 2);
  const farLines = [path(COLORS.sight, 1.6, true), path(0x9fe8ff, 2, true)]; // 远近对比用，白球靠近时也看得到

  /** 文字小牌，宽是高的两倍。 */
  const textLabel = (text, height) => {
    const picture = document.createElement('canvas');
    picture.width = 128; picture.height = 64;
    const pen = picture.getContext('2d');
    Object.assign(pen, { font: '700 54px system-ui, sans-serif', textAlign: 'center', textBaseline: 'middle',
      fillStyle: '#fff', strokeStyle: '#15181c', lineWidth: 12, lineJoin: 'round' });
    pen.strokeText(text, 64, 34);
    pen.fillText(text, 64, 34);
    const texture = new THREE.CanvasTexture(picture);
    texture.colorSpace = THREE.SRGBColorSpace;
    return new THREE.Mesh(new THREE.PlaneGeometry(2 * height, height), new THREE.MeshBasicMaterial({
      map: texture, depthTest: false, transparent: true,
    }));
  };

  // 钟面：平放在台布上，中心在假想球下方，12 点朝瞄准方向。
  const clock = new THREE.Group();
  const CLOCK_R = 95;
  const flat = (geometry, color, opacity, order) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, opacity, transparent: true, depthWrite: false,
    }));
    mesh.renderOrder = order;
    clock.add(mesh);
    return mesh;
  };
  flat(new THREE.CircleGeometry(CLOCK_R + 24, 96), 0x15181c, 0.55, 1);
  const wedge = flat(new THREE.BufferGeometry(), 0x9fe8ff, 0.45, 2);
  flat(new THREE.RingGeometry(CLOCK_R - 1, CLOCK_R + 1, 96), 0xffffff, 1, 3);
  for (let half = 0; half < 24; half++) { // 每半小时一格
    const turn = -half * Math.PI / 12, long = half % 2 ? 7 : 13;
    const tick = flat(new THREE.PlaneGeometry(2, long), 0xffffff, 1, 3);
    tick.position.set(-Math.sin(turn) * (CLOCK_R - long / 2), Math.cos(turn) * (CLOCK_R - long / 2), 0);
    tick.rotation.z = turn;
    if (half % 2) continue;
    const label = textLabel(half / 2 || 12, 20);
    label.material.depthTest = true;
    label.position.set(-Math.sin(turn) * (CLOCK_R + 12), Math.cos(turn) * (CLOCK_R + 12), 0);
    label.renderOrder = 4;
    clock.add(label);
  }
  scene.add(clock);

  // 瞄点刻度：每个角度一条竖线，从红球中心的高度到球顶上方，上面标角度。始终垂直于瞄准方向。
  const ruler = new THREE.Group();
  const RULER_TOP = 2 * r + 5 - r; // 相对红球中心
  const tickMaterial = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
  const normalTick = tickMaterial(0xffffff), targetTick = tickMaterial(0xff5fc4);
  const ticks = config.course.angles.map((angle) => {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(1, RULER_TOP), normalTick);
    line.position.y = RULER_TOP / 2;
    const label = textLabel(angle, 7);
    label.position.y = RULER_TOP + 4;
    line.renderOrder = 6;
    label.renderOrder = 7;
    ruler.add(line, label);
    return { angle, line, label };
  });
  scene.add(ruler);

  // 红球上的接触点：粉色是正确位置，橙色是玩家标的位置。
  const dot = (color) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(3.2, 24, 16), new THREE.MeshBasicMaterial({ color }));
    scene.add(mesh);
    return mesh;
  };
  const contactDot = dot(0xff5fc4), guessDot = dot(COLORS.yours);

  // 距离加倍：红球中心到接触点是第 1 段，再加同样长的第 2 段，末端是瞄点。随瞄准方向实时更新。
  const double = new THREE.Group();
  const DOUBLE_Y = r + 7;
  const bar = (color) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 2.4), tickMaterial(color));
    mesh.position.y = DOUBLE_Y;
    mesh.renderOrder = 6;
    double.add(mesh);
    return mesh;
  };
  const bars = [bar(0xff5fc4), bar(0xffffff)];
  const barLabels = [textLabel(1, 8), textLabel(2, 8)];
  const posts = [0xffffff, 0xff5fc4, 0xffffff].map((color) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, DOUBLE_Y), tickMaterial(color));
    mesh.position.y = DOUBLE_Y / 2;
    mesh.renderOrder = 6;
    double.add(mesh);
    return mesh;
  });
  for (const label of barLabels) {
    label.position.y = DOUBLE_Y + 7;
    label.renderOrder = 7;
    double.add(label);
  }
  scene.add(double);
  function updateDouble({ object: o, ghost: g }, aim) {
    double.position.copy(toWorld(o, r));
    const c = ((g.x - o.x) * Math.sin(aim) - (g.y - o.y) * Math.cos(aim)) / 2; // 接触点偏右多少毫米
    const visible = Math.abs(c) > 2; // 直球没有两段可画
    for (const [i, post] of posts.entries()) {
      post.position.x = i * c;
      post.visible = visible || i === 0;
    }
    for (const i of [0, 1]) {
      bars[i].visible = barLabels[i].visible = visible;
      bars[i].scale.x = Math.max(Math.abs(c), 0.01);
      bars[i].position.x = barLabels[i].position.x = (i + 0.5) * c;
    }
  }

  const sight = new THREE.Color(COLORS.sight);
  const background = new THREE.Color(COLORS.background);
  let view = config.views.stand;
  const topCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 10, 1000);

  // 俯视放大图：正确瞄准方向朝上，以两球中点为中心。rect 是物理像素。
  function renderInset(layout, rect) {
    const span = 140; // 画面高度对应的毫米数
    const halfW = (span / 2) * (rect.width / rect.height);
    Object.assign(topCamera, { left: -halfW, right: halfW, top: span / 2, bottom: -span / 2 });
    topCamera.updateProjectionMatrix();
    const middle = toWorld({
      x: (layout.object.x + layout.ghost.x) / 2, y: (layout.object.y + layout.ghost.y) / 2,
    });
    topCamera.position.copy(middle).setY(500);
    topCamera.up.copy(toWorld({ x: Math.cos(layout.aimAngle), y: Math.sin(layout.aimAngle) }));
    topCamera.lookAt(middle);
    for (const m of [mark, yourMark]) {
      m.quaternion.copy(topCamera.quaternion);
      m.scale.setScalar(0.5);
    }
    const shown = [ruler, double].map((g) => g.visible);
    ruler.visible = double.visible = false; // 俯视图里只看球的位置
    const y = canvas.height - rect.top - rect.height;
    renderer.setScissorTest(true);
    renderer.setScissor(rect.left, y, rect.width, rect.height);
    renderer.setViewport(rect.left, y, rect.width, rect.height);
    renderer.setClearColor(background);
    renderer.render(scene, topCamera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, canvas.width, canvas.height);
    [ruler.visible, double.visible] = shown;
  }

  return {
    setLayout(layout) {
      place(cue, cueShadow, layout.cue);
      place(object, objectShadow, layout.object);
      ghost.position.copy(toWorld(layout.ghost, r));
      mark.position.copy(ghost.position);
    },

    showGhost(visible) { ghost.visible = mark.visible = visible; },

    /** 提示：0 没有，1 进球线，2 进球线和假想球。 */
    showHint(level, layout) {
      const line = level > 0 ? potLine(layout, config) : null;
      guide(line?.from, line?.to);
      ghost.visible = mark.visible = level > 1;
    },

    /** 瞄点刻度，画在该瞄的那一侧。null 表示不画；highlight 是要标成粉色的角度。 */
    showRuler(layout, highlight = null) {
      ruler.visible = Boolean(layout);
      if (!layout) return;
      ruler.position.copy(toWorld(layout.object, r));
      for (const { angle, line, label } of ticks) {
        line.position.x = label.position.x = -layout.cutSide * aimOffset(angle, config);
        line.material = angle === highlight ? targetTick : normalTick;
        line.scale.x = angle === highlight ? 2 : 1;
        label.material.color.set(angle === highlight ? 0xff8fd6 : 0xffffff);
      }
    },

    /** 红球上的正确接触点。 */
    showContact(layout) {
      contactDot.visible = Boolean(layout);
      if (!layout) return;
      const k = r / dist(layout.object, layout.ghost);
      contactDot.position.copy(toWorld({
        x: layout.object.x + k * (layout.ghost.x - layout.object.x),
        y: layout.object.y + k * (layout.ghost.y - layout.object.y),
      }, r));
    },

    /** 玩家标的接触点。offset：从白球看过去，离红球中心多少个半径，正 = 右边。 */
    showGuess(layout, offset = 0) {
      guessDot.visible = Boolean(layout);
      if (!layout) return;
      const { cue: c, object: o } = layout;
      const a = Math.atan2(o.y - c.y, o.x - c.x), depth = Math.sqrt(1 - offset ** 2);
      guessDot.position.copy(toWorld({
        x: o.x + r * (offset * Math.sin(a) - depth * Math.cos(a)),
        y: o.y + r * (-offset * Math.cos(a) - depth * Math.sin(a)),
      }, r));
    },

    /** 瞄点 = 接触点的两倍距离。 */
    showDouble(visible) { double.visible = visible; },

    /** 远近对比：白球走向和进袋方向，画在球前面。null 表示不画。 */
    showLines(layout) {
      farLines[0](layout?.cue, layout?.ghost);
      farLines[1](layout?.ghost, layout?.pocket);
    },

    /** 看角度：0 不显示，1 白球走向和进袋方向两条线，2 再加钟面。 */
    showClock(level, layout) {
      clock.visible = level > 1;
      angleAim(null);
      anglePot(null);
      if (!level) return;
      const { ghost: center, aimAngle, cutAngle, cutSide } = layout;
      angleAim(layout.cue, {
        x: center.x + 130 * Math.cos(aimAngle), y: center.y + 130 * Math.sin(aimAngle),
      });
      anglePot(center, layout.pocket);
      clock.position.copy(toWorld(center, 0.8));
      clock.rotation.set(-Math.PI / 2, 0, aimAngle - Math.PI / 2);
      wedge.geometry.dispose();
      wedge.geometry = new THREE.CircleGeometry(
        CLOCK_R, 48, Math.PI / 2 - (cutSide > 0 ? cutAngle : 0), cutAngle,
      );
    },

    /** 练习答案。null 表示清除；contact 为 null 表示没碰到目标球。 */
    showAnswer(answer) {
      const contact = answer?.contact;
      yours.visible = yourMark.visible = Boolean(contact);
      if (contact) {
        yours.position.copy(toWorld(contact, r));
        yourMark.position.copy(yours.position);
      }
      correctPath(answer?.object, answer?.pocket);
      yourPath(contact && answer.object, answer?.end);
    },

    /** 动画中的球。drop 从 0 到 1：目标球沉入袋中。 */
    setBalls(position) {
      place(cue, cueShadow, position.cue);
      place(object, objectShadow, position.object, position.drop);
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

    /** inset：俯视放大图的位置（CSS 像素），null 表示不画。sight：是否画瞄准线。gap：球杆离母球多远，null 表示不画。 */
    render(layout, aimAngle, { inset = null, sight: showSight = true, gap = null } = {}) {
      placeStick(layout, aimAngle, gap);
      const pose = cameraPose(view, layout, aimAngle, camera.aspect, config);
      camera.position.copy(toWorld(pose.position, pose.position.z));
      camera.up.copy(toWorld(pose.up, pose.up.z));
      camera.lookAt(toWorld(pose.target, pose.target.z));
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
      for (const m of [mark, yourMark]) {
        m.quaternion.copy(camera.quaternion);
        m.scale.setScalar(1);
      }

      ruler.rotation.y = double.rotation.y = aimAngle - Math.PI / 2;
      if (double.visible) updateDouble(layout, aimAngle);

      renderer.setClearColor(background);
      renderer.render(scene, camera);

      // 瞄准线：直接在画布正中填 2 个物理像素宽的竖条。
      if (showSight) {
        renderer.setScissorTest(true);
        renderer.setScissor(canvas.width / 2 - 1, 0, 2, canvas.height);
        renderer.setClearColor(sight);
        renderer.clear();
        renderer.setScissorTest(false);
      }

      if (inset) {
        const k = canvas.width / canvas.clientWidth;
        renderInset(layout, {
          left: Math.round(inset.left * k), top: Math.round(inset.top * k),
          width: Math.round(inset.width * k), height: Math.round(inset.height * k),
        });
      }
    },
  };
}
