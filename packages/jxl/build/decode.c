// One JPEG XL codestream (a tile of a DNG 1.7 raw, Compression 52546) to pixels, for
// packages/jxl/lib/index.js. Two kinds of payload:
//  - lossless, the samples as the camera stored them (uses_original_profile): 16-bit unsigned in
//    the codestream's own units (a 12-bit sample stays 0..4095), as the DNG's black and white
//    levels count them;
//  - lossy (XYB): colours already, described by the codestream's colour encoding: linear sRGB as
//    32-bit floats, values above 1 kept.
// Results stay until the next decode or jxl_release(); the getters describe the last one.
#include <jxl/cms.h>
#include <jxl/decode.h>
#include <stdint.h>
#include <stdlib.h>

static void *pixels = NULL;
static uint32_t width = 0, height = 0, channels = 0, bits = 0, colorimetric = 0;

void jxl_release(void) {
  free(pixels);
  pixels = NULL;
  width = height = channels = bits = colorimetric = 0;
}

uint32_t jxl_width(void) { return width; }
uint32_t jxl_height(void) { return height; }
uint32_t jxl_channels(void) { return channels; }
uint32_t jxl_bits(void) { return bits; }
uint32_t jxl_colorimetric(void) { return colorimetric; }
void *jxl_pixels(void) { return pixels; }

// 0 on success, negative where it failed.
int jxl_decode(const uint8_t *data, size_t size) {
  jxl_release();
  JxlDecoder *dec = JxlDecoderCreate(NULL);
  if (!dec) return -1;
  int rc = -2;
  if (JxlDecoderSetCms(dec, *JxlGetDefaultCms()) != JXL_DEC_SUCCESS) goto done;
  if (JxlDecoderSubscribeEvents(dec, JXL_DEC_BASIC_INFO | JXL_DEC_COLOR_ENCODING | JXL_DEC_FULL_IMAGE) != JXL_DEC_SUCCESS) goto done;
  JxlDecoderSetInput(dec, data, size);
  JxlDecoderCloseInput(dec);
  for (;;) {
    JxlDecoderStatus status = JxlDecoderProcessInput(dec);
    if (status == JXL_DEC_BASIC_INFO) {
      JxlBasicInfo info;
      if (JxlDecoderGetBasicInfo(dec, &info) != JXL_DEC_SUCCESS) { rc = -3; goto done; }
      width = info.xsize;
      height = info.ysize;
      channels = info.num_color_channels;
      bits = info.bits_per_sample;
      colorimetric = info.uses_original_profile ? 0 : 1;
    } else if (status == JXL_DEC_COLOR_ENCODING) {
      if (!colorimetric) continue;
      JxlColorEncoding enc = {0};
      enc.color_space = channels == 1 ? JXL_COLOR_SPACE_GRAY : JXL_COLOR_SPACE_RGB;
      enc.white_point = JXL_WHITE_POINT_D65;
      enc.primaries = JXL_PRIMARIES_SRGB;
      enc.transfer_function = JXL_TRANSFER_FUNCTION_LINEAR;
      enc.rendering_intent = JXL_RENDERING_INTENT_RELATIVE;
      if (JxlDecoderSetOutputColorProfile(dec, &enc, NULL, 0) != JXL_DEC_SUCCESS) { rc = -4; goto done; }
    } else if (status == JXL_DEC_NEED_IMAGE_OUT_BUFFER) {
      JxlPixelFormat format = {channels, colorimetric ? JXL_TYPE_FLOAT : JXL_TYPE_UINT16, JXL_LITTLE_ENDIAN, 0};
      size_t needed = 0;
      if (JxlDecoderImageOutBufferSize(dec, &format, &needed) != JXL_DEC_SUCCESS) { rc = -5; goto done; }
      pixels = malloc(needed);
      if (!pixels) { rc = -6; goto done; }
      if (JxlDecoderSetImageOutBuffer(dec, &format, pixels, needed) != JXL_DEC_SUCCESS) { rc = -7; goto done; }
      if (!colorimetric) {
        JxlBitDepth depth = {JXL_BIT_DEPTH_FROM_CODESTREAM, 0, 0};
        if (JxlDecoderSetImageOutBitDepth(dec, &depth) != JXL_DEC_SUCCESS) { rc = -8; goto done; }
      }
    } else if (status == JXL_DEC_FULL_IMAGE || status == JXL_DEC_SUCCESS) {
      rc = pixels ? 0 : -9;
      goto done;
    } else if (status == JXL_DEC_NEED_MORE_INPUT) {
      rc = -10; // the codestream ends early
      goto done;
    } else if (status == JXL_DEC_ERROR) {
      rc = -11;
      goto done;
    }
  }
done:
  JxlDecoderDestroy(dec);
  if (rc != 0) jxl_release();
  return rc;
}
