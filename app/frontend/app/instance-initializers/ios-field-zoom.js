// The page lets people pinch to zoom, so its viewport tag sets no zoom limit. Without a limit, Safari on
// iPhone and iPad also zooms in by itself each time a field with text under 16px is tapped. Safari ignores
// maximum-scale for pinching (since iOS 10) but still uses it to hold back that jump, so the limit goes back
// on there only. The installed app's web view does obey the limit for pinching, so it is left alone.
import capabilities from '../utils/capabilities';

export function initialize() {
  const viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport || capabilities.system !== 'iOS' || capabilities.installed_app) { return; }
  if (viewport.content.indexOf('maximum-scale') === -1) { viewport.content += ', maximum-scale=1.0'; }
}

export default {
  name: 'ios-field-zoom',
  initialize
};
