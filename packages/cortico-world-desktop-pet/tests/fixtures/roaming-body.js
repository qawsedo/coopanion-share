export function createRoamingBody(_base, { kit, host }) {
  return kit.createBody(host, { figure: { draw() {} }, roam: 'free' });
}

export function createBodyWithoutEdgeMethods(base, options) {
  return { ...createRoamingBody(base, options), continueAcrossEdge: undefined, turnInAtEdge: undefined };
}

export function createFreeGroundBody(_base, { kit, host }) {
  return kit.createBody(host, { figure: { draw() {} }, roam: 'free', ground: 'free' });
}
