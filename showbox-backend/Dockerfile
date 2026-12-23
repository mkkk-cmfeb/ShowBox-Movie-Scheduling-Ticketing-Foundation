# Stage 1: Build the JAR with Maven and Java 21
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app

COPY pom.xml .
COPY src ./src
RUN mvn clean package -DskipTests -B

# Stage 2: Run the JAR with a lightweight Java 21 runtime
FROM eclipse-temurin:21-jre
WORKDIR /app

COPY --from=build /app/target/showbox-backend-0.0.1-SNAPSHOT.jar app.jar

EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "app.jar"]