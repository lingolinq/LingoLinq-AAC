// Works out the platform (system, browser, mobile or not) from the browser's own description of itself.
// Moved unchanged out of utils/capabilities.js (2026-11-10, #1201) so it can be tested with a made-up browser:
// there it ran once, when the module loaded, and no test could reach it. The parameters carry the names of the
// globals they stand in for so the body is the same text as before.
import { is_ipad_with_mac_agent } from './ipad_detect';

export function detect_platform(capabilities, navigator, window) {
  capabilities.system = "Desktop";
  capabilities.browser = "Web browser";
  capabilities.mobile = false;
  if(navigator.userAgent.match(/ipod|ipad|iphone/i)) {
    capabilities.mobile = true;
    capabilities.system = "iOS";
    var match = (navigator.appVersion || '').match(/OS (\d+)_(\d+)_?(\d+)?/), version, primary_version;
            
    if (match !== undefined && match !== null) {
        version = [
            parseInt(match[1], 10),
            parseInt(match[2], 10),
            parseInt(match[3] || 0, 10)
        ];
        capabilities.ios_version = version[0];
    }

    set_ios_browser(capabilities, navigator);
    var version = (navigator.userAgent.match(/OS\s+([\d_]+)\s+like/) || [])[1];
    version = parseInt(version && version.split(/_/)[0], 10);
    if(version && isFinite(version)) {
      capabilities.system_version = version;
    }
  } else if(is_ipad_with_mac_agent(navigator, window)) {
    // An iPad since iPadOS 13 reports a Mac agent, with no iOS version in it (#1201). It is iOS all the same. iOS speech
    // runs at a fifth of its rate without a version (utils/speecher.js adjusted_rate), so it gets Safari's version,
    // which matches iPadOS, or 13 where there is none (the app) or it is lower: a Mac agent means iPadOS 13 or later.
    capabilities.mobile = true;
    capabilities.system = "iOS";
    set_ios_browser(capabilities, navigator);
    var safari_version = parseInt((navigator.userAgent.match(/Version\/(\d+)/) || [])[1], 10);
    capabilities.system_version = (isFinite(safari_version) && safari_version > 13) ? safari_version : 13;
  } else if(navigator.userAgent.match(/android/i)) {
    capabilities.mobile = true;
    capabilities.system = "Android";
    capabilities.system_version = (navigator.userAgent.match(/Android (\d+(?:\.\d+)*)/) || [])[1];
    if(capabilities.installed_app) {
      capabilities.browser = "App";
      if(window.device && window.device.platform && window.device.platform.match(/fireos/i)) {
        capabilities.subsystem = "Kindle";
      }
    } else if(navigator.userAgent.match(/chrome/i)) {
      capabilities.browser = "Chrome";
    }
  } else if(navigator.userAgent.match(/windows phone/i)) {
    capabilities.mobile = true;
    capabilities.system = "Windows Phone";
  } else {
    if(navigator.userAgent.match(/macintosh/i)) {
      capabilities.system = "Mac"; // an iPad's Mac agent is taken above
    } else if(navigator.userAgent.match(/windows\snt/i)) {
      capabilities.system = "Windows";
    } else if(navigator.userAgent.match(/LingoLinq Desktop App/)) {
      capabilities.system = "Windows";
      capabilities.browser = "App";
    }
    if(navigator.userAgent.match(/chrome/i)) {
      capabilities.browser = "Chrome";
    } else if(navigator.userAgent.match(/firefox/i)) {
      capabilities.browser = "Firefox";
    } else if(navigator.userAgent.match(/msie/i)) {
      capabilities.browser = "IE";
    } else if(navigator.userAgent.match(/edge/i)) {
      capabilities.browser = "Edge";
    } else if(navigator.userAgent.match(/safari/i)) {
      capabilities.browser = "Safari";
    }
  }
  // #1201: any iPad or iPhone, and an iPad or iPhone inside the installed app (app-state's no_linky reads ios_app).
  // An iPad is iOS since 2026-12-29, so `system` alone says it; the flags stay for their readers.
  capabilities.ios_device = capabilities.system == "iOS";
  capabilities.ios_app = !!(capabilities.installed_app && capabilities.ios_device);
  if(capabilities.ios_app) {
    capabilities.browser = "App";
  }
  capabilities.readable_device_name = capabilities.readable_device_name || (capabilities.browser + " for " + capabilities.system);
}

// The browser on an iPad or iPhone: the installed app, Chrome (CriOS), or Safari. One rule for both iOS branches above.
function set_ios_browser(capabilities, navigator) {
  if(capabilities.installed_app) {
    capabilities.browser = "App";
  } else if(navigator.userAgent.match(/crios/i)) {
    capabilities.browser = "Chrome";
  } else if(navigator.userAgent.match(/safari/i)) {
    capabilities.browser = "Safari";
  }
}
