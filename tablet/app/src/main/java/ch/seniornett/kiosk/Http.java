package ch.seniornett.kiosk;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * The one way this app talks to the network.
 *
 * Both the profile and the update check fetch a document over the tunnel and
 * read it whole. They had a copy of this each, with different timeouts and
 * the same mistake in both: the status code was checked after the stream had
 * already been opened, so a 404 threw before the check could report it.
 */
final class Http {

    private Http() {
    }

    /** Reads the whole body, or throws. Not for the main thread. */
    static byte[] get(String url, int timeoutMs) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(timeoutMs);
        connection.setReadTimeout(timeoutMs);
        try {
            int status = connection.getResponseCode();
            if (status != 200) {
                throw new IllegalStateException("HTTP " + status + " from " + url);
            }
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[16384];
                int read;
                while ((read = stream.read(chunk)) != -1) {
                    buffer.write(chunk, 0, read);
                }
                return buffer.toByteArray();
            }
        } finally {
            connection.disconnect();
        }
    }
}
