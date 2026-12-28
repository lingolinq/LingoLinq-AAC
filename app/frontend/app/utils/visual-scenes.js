import { htmlSafe } from '@ember/template';
import i18n from './i18n';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const sceneData = {
  version: 1,
  id: 'demo-zoo',
  image_id: 'demo-zoo-photo',
  hotspots: [
    { id: 'giraffe', x: 41, y: 34, width: 24, height: 42, action: 'speak' },
    { id: 'butterfly', x: 65, y: 40, width: 16, height: 27, action: 'speak' }
  ]
};

export function validScene(scene) {
  const id = value => typeof value === 'string' && value.length <= 80 && value.match(ID)?.[0] === value;
  const text = value => typeof value === 'string' && value.trim().length > 0;
  if (!scene || scene.version !== 1 || !id(scene.id) || !id(scene.image_id) || !text(scene.title) ||
      !Array.isArray(scene.hotspots) || scene.hotspots.length === 0) {
    return false;
  }

  const ids = new Set();
  return scene.hotspots.every(hotspot => {
    if (!hotspot || !id(hotspot.id) || ids.has(hotspot.id) || hotspot.action !== 'speak' ||
        !text(hotspot.label) || !text(hotspot.vocalization)) {
      return false;
    }
    ids.add(hotspot.id);
    const { x, y, width, height } = hotspot;
    return [x, y, width, height].every(Number.isFinite) &&
      width > 0 && height > 0 && x - width / 2 >= 0 && x + width / 2 <= 100 &&
      y - height / 2 >= 0 && y + height / 2 <= 100;
  });
}

export function sceneCommand(value) {
  const match = typeof value === 'string' && value.match(/^:visual-scene\(([a-z0-9-]{1,80})\)$/);
  return match && match[0] === value && ID.test(match[1]) ? match[1] : null;
}

export function bundledScene(id) {
  if (id !== sceneData.id) { return null; }
  const scene = {
    ...sceneData,
    title: i18n.t('demo_zoo_title', "Our Trip to the Zoo"),
    hotspots: [
      { ...sceneData.hotspots[0], label: i18n.t('demo_zoo_giraffe', "Giraffe"), vocalization: i18n.t('demo_zoo_giraffe_phrase', "Look at the giraffe!") },
      { ...sceneData.hotspots[1], label: i18n.t('demo_zoo_butterfly', "Butterfly"), vocalization: i18n.t('demo_zoo_butterfly_phrase', "A butterfly!") }
    ]
  };
  if (!validScene(scene)) { return null; }

  return {
    ...scene,
    imagePath: 'images/scenes/demo-zoo.webp',
    hotspots: scene.hotspots.map(hotspot => ({
      ...hotspot,
      style: htmlSafe('left:' + hotspot.x + '%;top:' + hotspot.y + '%;width:' + hotspot.width + '%;height:' + hotspot.height + '%')
    }))
  };
}
