# Raise the Rack security floor to 3.2.9

## Scope and evidence

- The [bundle audit on #1463](https://github.com/lingolinq/LingoLinq-AAC/actions/runs/47215081320/job/144642354296) reported three advisories for Rack 3.2.8. Develop already has that version in its lockfile and the tab PR does not change dependencies.
- The [Rack 3.2.9 release](https://github.com/rack/rack/releases/tag/v3.2.9) is the patched 3.2-series release indicated by the audit for GHSA-frgv-948x-h96g, GHSA-r243-pfwh-7rpx, and GHSA-58mf-c3jj-277p.
- Keep this separate from the tab work. Raise the direct minimum and the locked Rack version only. No deploy or changes to advisory ignores.

## Verification

- Rack's tagged gemspec requires Ruby >= 2.4.0 and adds no runtime gem dependency. The project lockfile uses Ruby 3.4.13. Checked Rack 3.2.9 against every existing dependent Rack constraint, including Rails' < 3.3 bound. No other gem, Ruby or Bundler version changed. This was a static compatibility check, not a fresh Bundler resolution or a CI run.
- The security scan and Rails tests still need to run on this change. No attempts to probe vulnerable behavior and no live environment changes.
