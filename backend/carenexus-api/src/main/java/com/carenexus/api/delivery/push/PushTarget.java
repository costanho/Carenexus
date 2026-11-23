package com.carenexus.api.delivery.push;

import java.util.UUID;

/**
 * One registered device of the recipient.
 *
 * @param platform {@code IOS}, {@code ANDROID} or {@code WEB}
 * @param token    the push token as registered by the device
 * @param deviceId internal id of this registration
 * @param generation identifies the exact registration observed for this send
 */
public record PushTarget(String platform, String token, Integer deviceId, UUID generation) {

    public PushTarget(String platform, String token) {
        this(platform, token, null, null);
    }

    /** Never prints the token. */
    @Override
    public String toString() {
        return "PushTarget[platform=" + platform + "]";
    }
}
