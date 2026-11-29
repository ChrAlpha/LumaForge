import { writeAdobeXmp } from '../targets/adobe-xmp'

// A blue/red-asymmetric 32³ table spans four stored deflate blocks. These
// exact UTF-8 bytes are checked by the Node suites and the browser harness.
export function writeAdobeXmpVector() {
  const divisions = 32
  return writeAdobeXmp(
    {
      dimensions: 3,
      divisions,
      primaries: 'display-p3',
      gamma: 'gamma22',
      gamut: 'clip',
      samples: Uint16Array.from(
        { length: divisions ** 3 * 3 },
        (_, i) => (i * 67 + 17) % 65536,
      ),
    },
    'Copper & Sage',
    'Color',
  )
}

export const adobeXmpVectorSha256 =
  'fe774ee43cdb73e3c2f5c9356cb9bb73213261d9def8bc03de63062e4730075c'
