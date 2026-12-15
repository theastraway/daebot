package live.daebot.app;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class DaebotHostsTest {
    @Test
    public void hostTable() {
        Object[][] table = {
            {"daebot.live", true},
            {"DAEBOT.LIVE", true},
            {"www.daebot.live", true},
            {"sandbox.daebot.live", true},
            {"daebot.m-i-n-d.ai", true},
            {"Daebot.M-I-N-D.ai", true},
            {".daebot.live", false},
            {"evildaebot.live", false},
            {"daebot.live.evil.com", false},
            {"daebot.m-i-n-d.ai.evil.com", false},
            {"m-i-n-d.ai", false},
            {"shop.m-i-n-d.ai", false},
            {"x.daebot.m-i-n-d.ai", false},
            {"", false},
            {null, false},
        };
        for (Object[] row : table) {
            assertEquals(String.valueOf(row[0]), row[1], DaebotHosts.isDaebotHost((String) row[0]));
        }
    }

    @Test
    public void trustedPage() {
        assertEquals(true, DaebotHosts.isTrustedPage("https", "daebot.m-i-n-d.ai", -1));
        assertEquals(true, DaebotHosts.isTrustedPage("https", "daebot.live", 443));
        assertEquals(false, DaebotHosts.isTrustedPage("http", "daebot.m-i-n-d.ai", -1));
        assertEquals(false, DaebotHosts.isTrustedPage("https", "daebot.live", 8443));
        assertEquals(false, DaebotHosts.isTrustedPage("https", "m-i-n-d.ai", -1));
        assertEquals(false, DaebotHosts.isTrustedPage(null, "daebot.live", -1));
    }

    @Test
    public void primaryIsMindHost() {
        assertEquals("https://daebot.m-i-n-d.ai/", DaebotHosts.PRIMARY_URL);
        assertEquals("https://daebot.live/", DaebotHosts.FALLBACK_URL);
    }
}
