// The person picker: who you are when you walk the floor. A turning preview and a choice of man or
// woman, skin, height, outfit, hairstyle, hair and clothes shade. Kept in this browser.
import * as THREE from 'three';
import { SEXES, SKINS, OUTFITS, HAIRSTYLES, HAIR, CLOTHES, loadPerson, savePerson, makePerson, figure } from './people.js';

export function createPersonPanel({ el, onChange }) {
  let p = loadPerson();
  let renderer = null, scene, camera, model = null, raf = 0, t0 = 0;

  function setupPreview(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x2a2018, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2, 4, 3); scene.add(key);
    const rim = new THREE.DirectionalLight(0xffc27a, 1.2); rim.position.set(-3, 2, -2); scene.add(rim);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.7, 40), new THREE.MeshBasicMaterial({ color: 0xf5b324, transparent: true, opacity: 0.18 }));
    disc.rotation.x = -Math.PI / 2; scene.add(disc);
    camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    camera.position.set(0, 1.15, 4.2);
    camera.lookAt(0, 0.9, 0);
  }
  function showModel() {
    if (model) scene.remove(model);
    model = makePerson(p);
    scene.add(model);
  }
  function loop(now) {
    raf = requestAnimationFrame(loop);
    if (el.hidden) { cancelAnimationFrame(raf); raf = 0; return; }
    const t = now / 1000;
    if (!t0) t0 = t;
    const c = renderer.domElement;
    if (c.width !== c.clientWidth * renderer.getPixelRatio()) { renderer.setSize(c.clientWidth, c.clientHeight, false); camera.aspect = c.clientWidth / c.clientHeight; camera.updateProjectionMatrix(); }
    model.rotation.y = Math.PI * 0.15 + Math.sin((t - t0) * 0.5) * 0.9;
    model.userData.walk(t, false);
    renderer.render(scene, camera);
  }

  const seg = (name, opts, cur) => `<div class="pp-seg" role="radiogroup" aria-label="${name}">${opts.map(([v, label, swatch]) => `<button type="button" role="radio" aria-checked="${String(v) === String(cur)}" data-k="${name}" data-v="${v}" ${swatch ? `class="sw" style="--sw:${swatch}" title="${label}" aria-label="${label}"` : ''}>${swatch ? '' : label}</button>`).join('')}</div>`;
  const shade = (k) => `rgb(${Math.round(255 * k * 0.55)},${Math.round(255 * k * 0.42)},${Math.round(255 * k * 0.3)})`;
  function controls() {
    const sx = p.sex;
    return `<label>Figure</label>${seg('sex', SEXES, sx)}
        <label>Skin</label>${seg('skin', SKINS.map(([v, c]) => [v, v, c]), p.skin)}
        <label>Height</label>${seg('height', [[0, 'Short'], [1, 'Average'], [2, 'Tall']], p.height)}
        <label>Outfit</label>${seg('outfit', OUTFITS[sx].map((n, i) => [i, n]), p.outfit)}
        <label>Hair</label>${seg('hairStyle', HAIRSTYLES[sx].map((n, i) => [i, n]), p.hairStyle)}
        ${seg('hair', HAIR.map((k, i) => [i, ['Black', 'Dark brown', 'Light brown', 'Blond'][i], shade(k)]), p.hair)}
        <label>Clothes</label>${seg('clothes', CLOTHES.map((c, i) => [i, ['Plain', 'Cool', 'Warm'][i], `rgb(${c.map((x) => Math.round(x * 200)).join(',')})`]), p.clothes)}`;
  }
  function render() {
    // The preview canvas (and its WebGL context) is made once; only the controls and the model change.
    if (!renderer) {
      el.innerHTML = `<div class="sp-head"><b>Your person</b><small>who you are when you walk the floor (F)</small></div>
        <div class="pp-body"><canvas class="pp-preview" width="200" height="260" aria-label="Preview of your person"></canvas><div class="pp-ctl"></div></div>`;
      setupPreview(el.querySelector('.pp-preview'));
    }
    el.querySelector('.pp-ctl').innerHTML = controls();
    showModel();
    if (!raf) raf = requestAnimationFrame(loop);
  }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    const k = b.dataset.k;
    p = { ...p, [k]: k === 'sex' || k === 'skin' ? b.dataset.v : +b.dataset.v };
    // The afro is the man's fourth style; other choices keep their number across figures.
    savePerson(p);
    render();
    onChange?.(p);
  });
  return { open() { figure('male'); figure('female'); render(); }, get person() { return p; } };
}
