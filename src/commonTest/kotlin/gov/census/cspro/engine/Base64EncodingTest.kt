package gov.census.cspro.engine

import kotlin.io.encoding.Base64
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The "save bytes" download link (SaveBytesDialogFunction) builds a `data:` URL from Base64 text. It used to
 * carry its own encoder; that encoder is kept here as the reference to show that the standard library
 * produces exactly the same text (standard alphabet, '=' padding, no line breaks).
 */
class Base64EncodingTest {

    private fun referenceEncode(bytes: ByteArray): String {
        val base64Chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
        val sb = StringBuilder()
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xFF else 0
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xFF else 0
            sb.append(base64Chars[(b0 shr 2)])
            sb.append(base64Chars[((b0 and 0x03) shl 4) or (b1 shr 4)])
            sb.append(if (i + 1 < bytes.size) base64Chars[((b1 and 0x0F) shl 2) or (b2 shr 6)] else '=')
            sb.append(if (i + 2 < bytes.size) base64Chars[b2 and 0x3F] else '=')
            i += 3
        }
        return sb.toString()
    }

    @Test
    fun knownVectorsUseTheStandardAlphabetWithPadding() {
        assertEquals("", Base64.encode(byteArrayOf()))
        assertEquals("Zg==", Base64.encode("f".encodeToByteArray()))
        assertEquals("Zm8=", Base64.encode("fo".encodeToByteArray()))
        assertEquals("Zm9v", Base64.encode("foo".encodeToByteArray()))
        assertEquals("+/8=", Base64.encode(byteArrayOf(0xFB.toByte(), 0xFF.toByte())))
    }

    @Test
    fun standardLibraryEncoderMatchesTheEncoderItReplacedForEveryLengthUpTo200Bytes() {
        val random = Random(20261227)
        for (length in 0..200) {
            val bytes = random.nextBytes(length)
            assertEquals(referenceEncode(bytes), Base64.encode(bytes), "length $length")
        }
    }
}
