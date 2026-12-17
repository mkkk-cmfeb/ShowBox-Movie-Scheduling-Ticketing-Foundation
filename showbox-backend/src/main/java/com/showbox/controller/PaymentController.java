package com.showbox.controller;

import com.razorpay.Order;
import com.razorpay.RazorpayClient;
import com.showbox.service.SeatLockService;
import org.json.JSONObject;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/payment")
@CrossOrigin(origins = "*")
public class PaymentController {

    // ⚠️ PASTE YOUR RAZORPAY TEST KEYS HERE
    private static final String KEY_ID = "rzp_test_TMVnVixTkdMS28";
    private static final String KEY_SECRET = "Ud4bFW5I3qiCJG4JL7ZYqRok";

    @Autowired
    private SeatLockService seatLockService;

    @PostMapping("/create-order")
    public ResponseEntity<?> createOrder(@RequestBody Map<String, Object> data) {
        try {
            // 1. If this request is for movie tickets, verify active seat locks BEFORE creating an order
            if (data.containsKey("showId") && data.containsKey("seats") && data.containsKey("userEmail")) {
                Long showId = Long.parseLong(data.get("showId").toString());
                String userEmail = data.get("userEmail").toString();

                List<?> rawSeats = (List<?>) data.get("seats");
                List<String> seats = rawSeats.stream()
                        .map(Object::toString)
                        .toList();

                if (!seatLockService.areSeatsLockedByUser(showId, seats, userEmail)) {
                    return ResponseEntity.status(409).body(
                            Map.of("error", "Your seat reservation has expired or was taken. Please select seats again.")
                    );
                }
            }

            // 2. Safely read the total amount from React
            int amount = ((Number) data.get("amount")).intValue();

            // 3. Initialize Razorpay Client
            RazorpayClient razorpay = new RazorpayClient(KEY_ID, KEY_SECRET);

            // 4. Create an Order Request
            JSONObject orderRequest = new JSONObject();
            orderRequest.put("amount", amount * 100); // Razorpay accepts amount in paise (multiply by 100)
            orderRequest.put("currency", "INR");
            orderRequest.put("receipt", "receipt_" + System.currentTimeMillis());

            // 5. Create the order on Razorpay servers
            Order order = razorpay.orders.create(orderRequest);

            // 6. Return the created order details to React
            return ResponseEntity.ok(order.toString());

        } catch (Exception e) {
            e.printStackTrace();
            return ResponseEntity.status(500).body(Map.of("error", "Error creating Razorpay Order"));
        }
    }
}