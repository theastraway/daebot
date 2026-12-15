package live.daebot.app;

import java.util.Locale;

/**
 * The hosts that serve hosted Daebot (one Render service): daebot.live and its subdomains, and daebot.m-i-n-d.ai
 * exactly (MIND's own domain, reachable on networks whose filters block daebot.live, such as eero Advanced Security).
 * No other m-i-n-d.ai host is trusted. Twin of isDaebotHost in agent/ios AppDelegate.swift.
 */
public final class DaebotHosts {
    /** Where the app starts; daebot.live is the fallback the offline page tries next. */
    public static final String PRIMARY_URL = "https://daebot.m-i-n-d.ai/";
    public static final String FALLBACK_URL = "https://daebot.live/";

    private DaebotHosts() {}

    public static boolean isDaebotHost(String raw) {
        if (raw == null) return false;
        String host = raw.toLowerCase(Locale.ROOT);
        if (host.equals("daebot.live") || host.equals("daebot.m-i-n-d.ai")) return true;
        return host.endsWith(".daebot.live") && host.length() > ".daebot.live".length();
    }

    /** True for an https page on a Daebot host with the default port (-1 means none given). */
    public static boolean isTrustedPage(String scheme, String host, int port) {
        return "https".equalsIgnoreCase(scheme) && (port == -1 || port == 443) && isDaebotHost(host);
    }
}
