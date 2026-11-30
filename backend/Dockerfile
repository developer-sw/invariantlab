FROM eclipse-temurin@sha256:cdbc48132dd37b9e65cfccf2417c5668ac75046c4168af5486526eb9788f0e8f
WORKDIR /opt/invariantlab
COPY target/invariantlab-0.1.0.jar app.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-jar", "/opt/invariantlab/app.jar"]
