// Sends every www.squurl.com request to the same path on squurl.com.
export default {
  fetch(request) {
    const url = new URL(request.url);
    url.hostname = "squurl.com";
    return Response.redirect(url.toString(), 301);
  },
};
