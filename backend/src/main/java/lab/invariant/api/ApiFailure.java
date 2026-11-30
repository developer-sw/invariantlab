package lab.invariant.api;

import org.springframework.http.HttpStatus;

class ApiFailure extends RuntimeException {
    final HttpStatus status;

    ApiFailure(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }
}
