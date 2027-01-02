## 2026-12-21: a background on `#login_overlay` is laid out off-screen

`#login_overlay` reaches 500px past each screen edge (`top/bottom: -500px`, `padding: 530px`), so a gradient set
on it is sized and positioned over a box about 1,950px tall and most of it lands off-screen. Paint a background for
that overlay on its own `position: fixed; inset: 0; z-index: -1` layer. A mixin used by a rule must be defined above
that rule; `md-page-wash` now lives in `_variables.scss` for that reason. See
[app sign-in layout](../../2026-12-21_app-signin-layout.md).
