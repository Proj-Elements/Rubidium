export function canonicalProviderUrl(channelType, endpoint, topic = "") {
  const url = new URL(endpoint);
  const path = channelType === "ntfy" ? encodeURIComponent(topic) : "push";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  url.search = "";
  url.hash = "";
  return url;
}
