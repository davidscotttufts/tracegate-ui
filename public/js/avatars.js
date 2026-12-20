// Who you are in walk mode, one per view, seen from behind in the third-person camera (G switches
// to your own eyes and back):
//   every view  your person (people.js: the openflow3d MakeHuman figures, chosen in the person picker);
//            on the islands they take to a kayak at the water's edge, seated in it, paddling
// Without the figures (they failed to load, or ?simple-avatar) the older stand-ins are used:
//   islands  a beachcomber in a sun hat on land, a paddler in a kayak on the water
//   office   someone on a rolling desk chair
// Every avatar faces +z, like the robots, and stands on y = 0; walking bobs it.
import * as THREE from 'three';
import { makePerson, makePaddler, strokeAt } from './people.js';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...extra });
function mesh(geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; }

function person({ coat, legs = 0x2a2e38, skin = 0xd9a77c, hat = null, vest = null, long = false }) {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const legL = mesh(new THREE.CapsuleGeometry(0.11, 0.62, 4, 8), std(legs), 0.13, 0.42, 0);
  const legR = legL.clone(); legR.position.x = -0.13;
  body.add(legL, legR);
  body.add(mesh(new THREE.CapsuleGeometry(0.27, long ? 0.75 : 0.5, 4, 10), std(coat), 0, long ? 1.08 : 1.15, 0));
  if (vest) {
    const v = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.42, 12, 1, true), std(vest, { emissive: vest, emissiveIntensity: 0.25, side: THREE.DoubleSide }), 0, 1.22, 0);
    body.add(v);
    body.add(mesh(new THREE.TorusGeometry(0.3, 0.025, 4, 16), std(0xdfe6ee, { emissive: 0xffffff, emissiveIntensity: 0.4 }), 0, 1.12, 0)).children.at(-1).rotation.x = Math.PI / 2;
  }
  const armL = mesh(new THREE.CapsuleGeometry(0.08, 0.5, 4, 8), std(coat), 0.34, 1.15, 0);
  const armR = armL.clone(); armR.position.x = -0.34;
  body.add(armL, armR);
  body.add(mesh(new THREE.SphereGeometry(0.2, 16, 12), std(skin), 0, 1.72, 0));
  if (hat) {
    const h = mesh(new THREE.SphereGeometry(0.235, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std(hat, { roughness: 0.35 }), 0, 1.76, 0);
    body.add(h);
    body.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.03, 18), std(hat, { roughness: 0.35 }), 0, 1.77, 0.03));
  }
  g.userData.walk = (t, moving) => {
    const s = moving ? Math.sin(t * 9) : 0;
    legL.rotation.x = s * 0.55; legR.rotation.x = -s * 0.55;
    armL.rotation.x = -s * 0.45; armR.rotation.x = s * 0.45;
    body.position.y = moving ? Math.abs(Math.cos(t * 9)) * 0.05 : 0;
  };
  return g;
}

const Y_UP = new THREE.Vector3(0, 1, 0), GRIP = 0.32; // grips: where the hands go on the shaft (±x)
function kayak(rider = null) {
  const g = new THREE.Group();
  const hull = mesh(new THREE.SphereGeometry(1, 20, 10), std(0xf0592a, { roughness: 0.4 }), 0, 0.12, 0);
  hull.scale.set(0.38, 0.2, 1.9);
  g.add(hull);
  g.add(mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.06, 16), std(0x1c1c1c), 0, 0.31, 0));
  // Your own person in the cockpit when there is one; the old stand-in otherwise.
  if (rider) g.add(rider);
  else {
    g.add(mesh(new THREE.CapsuleGeometry(0.2, 0.35, 4, 8), std(0xffd23f), 0, 0.62, 0));
    g.add(mesh(new THREE.SphereGeometry(0.16, 14, 10), std(0xd9a77c), 0, 1.02, 0));
  }
  const paddle = new THREE.Group();
  paddle.position.set(0, rider ? 0.78 : 0.72, rider ? 0.42 : 0.25);
  // A touring kayak paddle: an oval carbon shaft with grips and drip rings, and at each end a
  // spooned, asymmetric blade (longer on its upper edge), the two feathered 30° apart.
  const carbon = std(0x1e2126, { roughness: 0.3, metalness: 0.35 });
  const shaft = mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.78, 12), carbon); shaft.rotation.z = Math.PI / 2; shaft.scale.z = 1.15; paddle.add(shaft);
  for (const x of [-0.3, 0.3]) { const grip = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 12), std(0x3a3f47, { roughness: 0.9 })); grip.rotation.z = Math.PI / 2; grip.position.x = x; paddle.add(grip); }
  for (const x of [-0.72, 0.72]) { const ring = mesh(new THREE.TorusGeometry(0.045, 0.008, 6, 18), std(0xe8e8e8, { roughness: 0.4 })); ring.rotation.y = Math.PI / 2; ring.position.x = x; paddle.add(ring); }
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -0.018);
  bladeShape.bezierCurveTo(0.12, -0.05, 0.3, -0.075, 0.44, -0.06);
  bladeShape.quadraticCurveTo(0.49, -0.02, 0.48, 0.03);
  bladeShape.bezierCurveTo(0.46, 0.1, 0.3, 0.11, 0.14, 0.07);
  bladeShape.lineTo(0, 0.018);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 16 });
  // Spoon the blade: bow it back along its width so the power face is concave.
  { const pa = bladeGeo.attributes.position; for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i); pa.setZ(i, pa.getZ(i) - 0.35 * y * y - 0.04 * x * x); } bladeGeo.computeVertexNormals(); }
  const bladeM = std(0xf4c21a, { roughness: 0.35, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    const b = mesh(bladeGeo, bladeM);
    b.position.x = side * 0.86;
    b.scale.x = side;
    b.rotation.x = side > 0 ? 0 : Math.PI / 6; // feathered
    paddle.add(b);
    const throat = mesh(new THREE.CylinderGeometry(0.016, 0.022, 0.12, 10), carbon); throat.rotation.z = Math.PI / 2; throat.position.x = side * 0.86; paddle.add(throat);
  }
  g.add(paddle);
  // The wake: a pale V that shows while you move.
  const wake = mesh(new THREE.RingGeometry(0.4, 0.75, 24, 1, Math.PI * 1.15, Math.PI * 0.7), new THREE.MeshBasicMaterial({ color: 0xe8f6ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }), 0, 0.04, -1.5);
  wake.rotation.x = -Math.PI / 2;
  wake.castShadow = false;
  g.add(wake);
  // The paddle runs the stroke (strokeAt) and your arms follow it: each palm on its grip, fists closed.
  paddle.rotation.order = 'YZX'; // yaw, then the shaft's tilt, then its feather about itself
  const rest = paddle.position.clone();
  const mid = new THREE.Vector3(), axis = new THREE.Vector3(), q = new THREE.Quaternion();
  const gL = new THREE.Vector3(), gR = new THREE.Vector3(), pL = new THREE.Vector3(), pR = new THREE.Vector3();
  let amp = 0;
  g.userData.walk = (t, moving) => {
    amp += ((moving ? 1 : 0) - amp) * 0.06;
    const st = strokeAt(t, amp);
    rider?.userData.walk(t, moving, st);
    // The shaft's middle stays in front of the chest and turns with the trunk.
    mid.set(0, rest.y + 0.02 * amp, rest.z + 0.14 * amp).applyAxisAngle(Y_UP, st.yaw * 0.6); // arms out, not at the chest
    paddle.position.copy(mid);
    paddle.rotation.set(st.feather, st.yaw, st.tilt);
    if (rider?.userData.reach && rider.userData.hands?.[0]) {
      g.updateMatrixWorld(true);
      paddle.updateMatrixWorld(true);
      gL.set(GRIP, 0, 0).applyMatrix4(paddle.matrixWorld); gR.set(-GRIP, 0, 0).applyMatrix4(paddle.matrixWorld);
      axis.set(1, 0, 0).applyQuaternion(paddle.getWorldQuaternion(q)).normalize();
      // Elbows down and out, a little behind.
      g.getWorldQuaternion(q);
      pL.set(0.7, -1, -0.35).normalize().applyQuaternion(q); pR.set(-0.7, -1, -0.35).normalize().applyQuaternion(q);
      rider.userData.reach([gL, gR], axis, [pL, pR]);
    }
    g.children[0].rotation.z = Math.sin(t * 1.3) * 0.04;
    wake.material.opacity += ((moving ? 0.5 : 0) - wake.material.opacity) * 0.1;
    wake.scale.setScalar(1 + (moving ? Math.sin(t * 6) * 0.08 : 0));
  };
  return g;
}

function chair() {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  g.add(spin);
  const dark = std(0x2b2f36, { roughness: 0.5, metalness: 0.4 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = mesh(new THREE.BoxGeometry(0.06, 0.05, 0.42), dark, Math.sin(a) * 0.2, 0.1, Math.cos(a) * 0.2);
    leg.rotation.y = a;
    spin.add(leg, mesh(new THREE.SphereGeometry(0.05, 8, 6), dark, Math.sin(a) * 0.4, 0.05, Math.cos(a) * 0.4));
  }
  spin.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.38, 8), dark, 0, 0.3, 0));
  const fabric = std(0x3b7dd8, { roughness: 0.8 });
  spin.add(mesh(new THREE.BoxGeometry(0.56, 0.09, 0.52), fabric, 0, 0.52, 0));
  spin.add(mesh(new THREE.BoxGeometry(0.54, 0.62, 0.08), fabric, 0, 0.88, -0.26));
  const rider = person({ coat: 0x8a5cf6, legs: 0x2a2e38 });
  rider.scale.setScalar(0.92);
  rider.position.set(0, -0.02, 0.02);
  // Seated: thighs forward. Simplest honest pose: lower the rider into the seat.
  rider.children[0].children[0].rotation.x = -1.35; rider.children[0].children[1].rotation.x = -1.35;
  rider.children[0].children[0].position.set(0.13, 0.58, 0.22); rider.children[0].children[1].position.set(-0.13, 0.58, 0.22);
  spin.add(rider);
  g.userData.walk = (t, moving) => { spin.rotation.y = moving ? Math.sin(t * 2.2) * 0.12 : 0; spin.position.y = moving ? Math.abs(Math.sin(t * 12)) * 0.015 : 0; };
  return g;
}

// On the islands you walk the beaches in a sun hat and take to the kayak at the water's edge.
function islander(isLand, walker = person({ coat: 0x2bb3a3, legs: 0xe8d6b0, hat: 0xf1d79a }), rider = null) {
  const g = new THREE.Group();
  const boat = kayak(rider);
  g.add(walker, boat);
  g.userData.walk = (t, moving) => {
    const land = isLand ? isLand(g.position.x, g.position.z) : true;
    walker.visible = land; boat.visible = !land;
    (land ? walker : boat).userData.walk(t, moving);
  };
  return g;
}

const MAKE = {
  islands: islander,
  office: chair,
};

/** The avatar for a view (a fresh object each time). */
export function makeAvatar(view, { isLand, person: p } = {}) {
  let g;
  if (p) g = view === 'islands' ? islander(isLand, makePerson(p), makePaddler(p)) : makePerson(p);
  else g = view === 'islands' ? islander(isLand) : (MAKE[view] || (() => person({ coat: 0x37474f })))();
  g.name = `avatar:${view}`;
  g.traverse((o) => { o.raycast = () => {}; }); // never in the way of a pick
  return g;
}
