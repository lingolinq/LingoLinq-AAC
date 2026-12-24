**A Cloud Run job reaches a run.app URL as internal traffic only with `--vpc-egress all-traffic`.**
The other jobs, the web service and the worker pool in `deploy-cloudrun.yml` use
`private-ranges-only`, and run.app resolves to public addresses, so a call copied from their config
leaves over the internet and is refused once ingress is `internal-and-cloud-load-balancing`. The
subnet also needs Private Google Access. While ingress is still `all`, both settings return HTTP 200,
so a passing call proves nothing about the route: read `remoteIp` in the target's request log, which
Google documents as 0.0.0.0 for this path.
