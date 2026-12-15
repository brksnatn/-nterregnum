// Alt alan adları arasında (örn. malikaneforum.tr ↔ oyun.malikaneforum.tr)
// Supabase oturumunu paylaşmak için çerez tabanlı depo.
//
// Oturum JSON'u tek çerezin ~4 KB sınırını aşabildiği için `${key}.0`, `${key}.1`…
// parçalarına bölünür. Paylaşımın çalışması için forum da AYNI depoyu ve aynı
// `storageKey`'i (varsayılan: sb-<proje-ref>-auth-token) kullanmalıdır.
//
// Not: Bu çerezler HttpOnly değildir ve üst alan adındaki her alt alan adına
// gönderilir; yalnızca güvendiğiniz alt alan adlarıyla kullanın.

const CHUNK_SIZE = 3000 // kodlanmış karakter; ad ve öznitelikler dahil 4 KB altında kalır
const MAX_AGE = 60 * 60 * 24 * 400 // tarayıcıların izin verdiği üst sınır (~400 gün)

export function createSharedCookieStorage(domain) {
  const attributes = `; Domain=${domain}; Path=/; SameSite=Lax; Secure`

  const readJar = () => {
    const jar = {}
    for (const part of document.cookie.split('; ')) {
      const eq = part.indexOf('=')
      if (eq > 0) jar[part.slice(0, eq)] = part.slice(eq + 1)
    }
    return jar
  }

  const writeCookie = (name, value, maxAge) => {
    document.cookie = `${name}=${value}${attributes}; Max-Age=${maxAge}`
  }

  const removeItem = (key) => {
    const jar = readJar()
    for (let i = 0; jar[`${key}.${i}`] !== undefined; i++) writeCookie(`${key}.${i}`, '', 0)
  }

  return {
    getItem(key) {
      const jar = readJar()
      let encoded = ''
      let i = 0
      for (; jar[`${key}.${i}`] !== undefined; i++) encoded += jar[`${key}.${i}`]
      return i === 0 ? null : decodeURIComponent(encoded)
    },
    setItem(key, value) {
      removeItem(key)
      // Önce bütün değeri kodla, sonra böl: okurken parçalar birleştirilip tek seferde çözülür.
      const encoded = encodeURIComponent(value)
      for (let i = 0; i * CHUNK_SIZE < encoded.length; i++) {
        writeCookie(`${key}.${i}`, encoded.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE), MAX_AGE)
      }
    },
    removeItem,
  }
}
