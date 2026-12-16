// Most timestamps identify one frame. Avoid synchronous GPU readback and JPEG
// encoding on the UI thread unless duplicate timestamps actually require it.
export async function resolveVisibleFrame(image, resolve, sample, current) {
  let frame;
  try {
    frame = await resolve(image);
  } catch (error) {
    if (!current()) return null;
    if (!String(error?.message).includes("重复时间戳需要画面校验")) throw error;
    frame = await resolve({ ...image, sample: sample() });
  }
  return current() ? frame : null;
}
