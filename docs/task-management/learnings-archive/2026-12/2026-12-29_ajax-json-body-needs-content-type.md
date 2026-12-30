**A JSON body sent through `persistence.ajax` without `contentType: 'application/json'` stores no rows and reports success.**
jQuery labels the string as a form, Rails finds no matching params, and an endpoint that accepts an
empty list answers `200`. The caller then drops its queue, so the rows are lost with no error anywhere. The request
still reaches the server: "no rows stored" never means "the data did not leave the device".
Set the content type, and test the request against the real route: a controller spec that passes a
Ruby hash as `params` never sees the encoding. Before reporting that data reaches the server, send the
body the browser sends and count the rows. Example of a correct call: `app/frontend/app/services/telemetry.js:104`.
