// Token letto dall'intestazione "authorization". trim: un token incollato sul telefono può portarsi dietro
// uno spazio o un a capo; il browser lo toglie da solo, l'app Android no (a voce dava "Token non valido").
export function tokenFromHeader(value) {
  return String(value || '').replace(/^Bearer\s+/i, '').trim();
}
