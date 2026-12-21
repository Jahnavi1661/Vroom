Vroom -- Feature Requirements & Enhancement Plan
1. Product goal
Turn Vroom into a functional, end-to-end ride-sharing application with a
smooth experience for both riders and drivers. The application should
use real PostgreSQL data throughout the booking journey, not hardcoded
or mock ride records.

The product direction takes inspiration from: - Hopr: route-based
carpool matching, planned and recurring commutes, verified profiles,
seat selection, ride coordination, chat/group chat, live ride progress
and timely updates. - Rapido: a simple booking journey, clear ride
status updates, trip tracking, safety support, two-way ratings and an
easy way to report issues.

These are product references, not features to copy blindly. Vroom should
implement a focused set of features appropriate to its carpooling use
case.
2. User accounts and profiles
2.1 Personal profile
Show: - Name, email and phone number. - Profile photo (optional). -
Account role: Rider, Driver, or both if the account supports both
roles. - Driver vehicle details when the user has a driver profile. -
Verification status, where verification is implemented. - Edit-profile
option.
2.2 Ride activity and statistics
Show information calculated from actual database records: - Total rides
requested/booked. - Completed rides. - Upcoming confirmed rides. -
Cancelled rides. - Rides offered as a driver. - Rides completed as a
driver. - Total distance travelled, if distance data is available.

Separate rider activity from driver activity so users can easily
understand their history.
2.3 Frequent routes and saved places
Identify commonly travelled routes from completed ride records. For
example:

Home → Office - Home: Indiranagar - Office: Whitefield - Trips on
this route: 12

Allow users to: - Save places such as Home, Office and Other. - Edit or
remove saved places. - Save a route as a frequent route. - Book or
search for that route again. - See the number of completed trips on a
route.

Frequent routes should be based on normalized pickup/drop locations and
completed rides. Do not treat a cancelled or merely requested ride as a
completed journey.
3. Driver availability and ride posting
3.1 Active / Offline status
Add a clear availability toggle to the driver dashboard: - Go
Active: the driver is available for immediate ride requests and can
appear in relevant active-driver results. - Go Offline: stop showing
the driver as available for new immediate requests. - Show the driver's
current status and make it easy to change.

Going offline must not automatically cancel rides or bookings that the
driver has already accepted. The driver should still be able to manage
existing commitments.
3.2 Post a ride in advance
Drivers must be able to schedule a ride even when they are currently
offline.

Ride posting fields: - Pickup location. - Destination. - Travel date. -
Departure time. - Available seats. - Vehicle type and vehicle details. -
Price per seat / contribution amount. - Optional notes for riders. -
Optional pickup point or meeting instructions.

Example: A driver can post today's details for a trip from Indiranagar
to Whitefield tomorrow at 9:00 AM.
3.3 Immediate and scheduled rides
Support two ride types: - Immediate ride: intended for a driver who
is active and available now. - Scheduled ride: published in advance
for a future departure time.

A scheduled ride should be discoverable before departure, even if the
driver is not currently online. It should stop accepting requests when
the departure time has passed, the ride is full, or the driver cancels
it.
3.4 Driver ride management
Drivers should be able to: - View active, scheduled, requested,
confirmed and completed rides. - Edit a scheduled ride before bookings
make the change unsafe or invalid. - Cancel a ride and provide a
reason. - See the number of seats available and booked. - View each
rider request and its status. - Mark a ride as started and completed.

If a ride already has confirmed riders, cancellation must trigger
notifications and the appropriate refund workflow.
4. Rider ride discovery and requests
4.1 Search
Allow riders to search using: - Pickup. - Destination. - Travel date. -
Preferred departure time or time range. - Number of seats. - Vehicle
type, if relevant.
4.2 Smart route matching
Inspired by Hopr's route-based carpool discovery: - Show rides
travelling along the requested route or a reasonably close route. -
Consider departure time and seat availability. - Rank closer route/time
matches first. - Clearly show when a result requires the rider to walk
to a designated pickup point. - Allow filters such as car-only or
vehicle type if supported.

Do not show a ride as available if it is cancelled, completed, past
departure, full, or otherwise not bookable.
4.3 Ride cards
Each result should show: - Driver name and profile photo. - Driver
verification status, if available. - Rating and completed-ride count,
once ratings exist. - Vehicle details. - Pickup and drop locations. -
Departure date and time. - Available seats. - Price per seat. - Route
match information. - Ride status.
4.4 Request a seat
When a rider selects a ride: 1. Show the ride details and fare
breakdown. 2. Rider chooses the number of seats. 3. Rider submits a
request. 4. Create a real RideRequest record in the database. 5. Notify
the driver and show the request in the driver's dashboard. 6. Show the
rider a clear Pending status.

Requesting a ride must not immediately confirm the booking or deduct
payment.

Possible request statuses: - Pending. - Accepted. - Rejected. -
Withdrawn / Cancelled. - Expired.

Prevent duplicate active requests from the same rider for the same ride
unless the existing request has been withdrawn or rejected.
5. Driver acceptance and booking confirmation
5.1 Driver decision
The driver can accept or reject a pending request. Before accepting,
validate that: - The ride is still bookable. - The requested seats are
still available. - The ride has not been cancelled or started. - The
request belongs to that ride.

Use a database transaction or equivalent safe operation when accepting
requests and reserving seats, so two requests cannot overbook the same
seats.
5.2 Rider notification
When the driver accepts: - Update the request status. - Notify the rider
in the application. - Show the accepted request in the rider's upcoming
activity. - Display the amount due and a Pay Now action. - Clearly show
that the booking is awaiting payment, not yet confirmed.

If rejected, notify the rider and explain that the request was not
accepted.
5.3 Payment
After acceptance, show: - Driver and vehicle details. - Pickup and
destination. - Date and departure time. - Number of seats. - Fare per
seat and total amount. - Payment status and payment action.

Payment states: - Pending. - Processing. - Successful. - Failed. -
Refunded / Refund pending.

For the first implementation, a clearly labelled test/simulated payment
flow may be used. Do not represent a simulated payment as a real
transaction. Later, integrate a payment provider such as Razorpay and
verify payment server-side using the provider's confirmation/webhook.

Only confirm the booking after successful payment confirmation. Update
seat availability safely and make the confirmed booking visible to both
parties.
6. Cancellation -- rider and driver
A Cancel Ride button must be available in the appropriate ride
details and booking screens. Cancellation is a core feature, not an
optional finishing touch.
6.1 Rider cancellation
A rider should be able to: - Cancel a pending request / withdraw it. -
Cancel an accepted but unpaid request. - Cancel a confirmed and paid
booking, subject to the cancellation policy. - Select a cancellation
reason (optional initially). - See the cancellation result and refund
status.

After cancellation: - Update the request/booking status in the
database. - Release the reserved seat when appropriate. - Notify the
driver. - Prevent the cancelled booking from appearing as an active
upcoming booking. - Show it in ride history as Cancelled.
6.2 Driver cancellation
A driver should be able to cancel a posted ride. The interface should: -
Ask for confirmation before cancellation. - Ask for a reason, especially
if riders are already confirmed. - Warn the driver if riders have
paid. - Notify all affected riders. - Cancel associated pending requests
and confirmed bookings as appropriate. - Start the refund process for
paid bookings. - Release seats and prevent new requests.
6.3 Cancellation rules and safeguards
- Do not silently delete ride, request, booking or payment records.
  Preserve history using status fields.
- Do not allow cancellation of a completed ride through the normal
  Cancel Ride action.
- Prevent accidental double cancellation.
- Make cancellation idempotent so repeated requests do not release
  seats or refund twice.
- Display a clear cancellation policy before payment. Any cancellation
  fee or refund amount must follow the policy configured by Vroom; do
  not invent a fee.
- Keep payment status separate from booking status.
- If a driver cancels after payment, show Refund Pending until the
  payment provider confirms the refund.
6.4 Cancellation UI
Show the button based on the user's role and the booking state: - Rider:
Cancel Request while pending; Cancel Booking when
accepted/confirmed and cancellation is allowed. - Driver: Cancel
Ride for a ride they own, with a warning if riders are attached. -
After cancellation: show Cancelled and the cancellation/refund
details rather than an active action button.
7. Notifications and ride updates
Provide an in-app notifications area and notification indicators for
important events: - Rider submits a request. - Driver accepts or
rejects. - Payment succeeds or fails. - Booking is confirmed. - Rider or
driver cancels. - Ride departure time or pickup details change. - Driver
marks the ride as started or completed. - New chat message arrives.

Notifications should be stored in the database so users can see them
after logging in again. Real-time delivery can be added with Socket.IO;
the database remains the source of truth.
8. Chat and coordination
8.1 One-to-one chat
Allow the rider and driver to chat after the request is accepted and the
booking is confirmed (or at the precise stage chosen by the product's
access policy).

Include: - Sender and message timestamp. - Chronological message
history. - Unread message indicator. - Persistent messages stored in
PostgreSQL. - Access restricted to the rider and driver involved in that
booking.
8.2 Group chat
For a ride with multiple confirmed riders, consider one booking/ride
group conversation so the driver can coordinate pickup details with all
confirmed riders. This is inspired by Hopr's group coordination
approach.
8.3 Real-time implementation
Use Socket.IO for instant message delivery and new-message indicators.
Persist each message in the database; refreshing the page or
reconnecting must not erase messages.

Do not expose personal phone numbers by default. In-app chat should be
the primary coordination channel.
9. Live ride progress and pickup coordination
Inspired by Hopr's live ride progress and Rapido's trip-tracking
approach, add this after the core booking flow works: - Driver can mark
the ride as Started. - Rider can see the ride's current status. - If
location sharing is implemented and permission is granted, show the
driver's live or periodically updated location during the active trip. -
Show pickup instructions and a map/navigation link. - Show
arrival/progress updates. - Stop sharing trip location when the ride is
completed or cancelled.

Location sharing must be permission-based, limited to the relevant ride
and time period, and not exposed to unrelated users.
10. Safety, trust and support
Use practical safety patterns inspired by ride-hailing apps: - Display
useful driver/rider profile details and ride history. - Add a two-way
rating and review after a completed ride. - Allow users to report a
problem or inappropriate behaviour. - Provide a Help / Support entry
point from active and completed ride details. - Consider an
emergency/SOS feature only when there is a reliable escalation process
behind it. - Show trip details and relevant participants clearly. - Keep
booking and cancellation history for accountability.

Do not claim that users are verified unless a real verification process
has been completed. Do not present an SOS button as operational unless
it connects to a real, tested support/emergency workflow.
11. Daily and recurring commutes
Inspired by Hopr's daily commute functionality, consider: - Save a
regular route such as Home → Office. - Set preferred days and departure
time. - Create or publish recurring ride offers for selected days. -
Pause or resume a recurring schedule. - Cancel one occurrence without
deleting the entire recurring schedule. - Notify users when a matching
ride becomes available.

For an initial version, it is enough to save a frequent route and let
the user quickly create/search a ride from it. Automated recurring ride
generation can be a later phase.
12. Suggested database design
Keep these concepts separate:

  Model           Responsibility
  User            Authentication and common profile information
DriverProfile   Driver-specific details, vehicle and availability
SavedLocation   Home, Office and other saved places
Ride            A driver's offered journey, route, time, seats and lifecycle
RideRequest     A rider's request for seats on a particular ride
Booking         Confirmed reservation after acceptance and payment
Payment         Payment attempts, provider reference and refund status
Notification    Persistent user notifications
Conversation    Chat associated with a ride or booking
Message         Individual persisted chat messages
Rating          Post-ride feedback between participants
SupportReport   Issue/report submitted by a user
RecurringRide   Optional template for repeated commute offers

Important design rules: - A Ride can have multiple RideRequests. - Each
RideRequest belongs to one rider and one Ride. - A Booking should
represent a confirmed reservation and reference the relevant rider, ride
and request. - Payment records must be separate from booking status. - A
ride's available seats must be updated atomically when a booking is
confirmed. - Preserve cancelled and completed records for history and
support. - Add indexes for common searches such as ride date,
pickup/drop, status and driver ID. - Enforce authorization on the
backend; hiding a button in the frontend is not sufficient.
13. Suggested status lifecycle
Ride lifecycle
SCHEDULED → ACTIVE/OPEN → IN_PROGRESS → COMPLETED

A ride may instead become CANCELLED. The exact meaning of ACTIVE/OPEN
should be consistent: it means the ride is published and accepting
requests, not necessarily that the vehicle is already moving.
Request lifecycle
PENDING → ACCEPTED → PAYMENT_PENDING → CONFIRMED

Alternative outcomes: REJECTED, CANCELLED, EXPIRED, or
PAYMENT_FAILED.
Booking lifecycle
PENDING_PAYMENT → CONFIRMED → IN_PROGRESS → COMPLETED

Alternative outcomes: CANCELLED, REFUND_PENDING, REFUNDED.

Keep request, ride, booking and payment statuses separate. A single
status field should not attempt to represent all four processes.
14. Implementation roadmap
Phase 1 -- Core functionality
- [ ] Update rider and driver profile pages.
- [ ] Add ride history and statistics from real records.
- [ ] Add saved places and frequent routes.
- [ ] Add driver Active / Offline control.
- [ ] Add advance scheduled ride posting.
- [ ] Add rider ride search and route matching.
- [ ] Add real ride requests.
- [ ] Add driver accept/reject actions.
Phase 2 -- Booking and cancellation
- [ ] Add rider notifications for accept/reject.
- [ ] Add payment-pending and booking-confirmation states.
- [ ] Add seat reservation and concurrency protection.
- [ ] Add rider Cancel Request / Cancel Booking.
- [ ] Add driver Cancel Ride.
- [ ] Add cancellation reasons and confirmation prompts.
- [ ] Add affected-user notifications and refund status handling.
- [ ] Preserve cancellation history.
Phase 3 -- Communication
- [ ] Add persistent in-app notifications.
- [ ] Add booking-specific chat.
- [ ] Add Socket.IO real-time messaging.
- [ ] Add group chat for shared rides if needed.
- [ ] Add unread message indicators.
Phase 4 -- Payments and trip experience
- [ ] Implement a clearly labelled test payment flow.
- [ ] Integrate a real payment provider.
- [ ] Verify payments and refunds server-side.
- [ ] Add ride start/completion actions.
- [ ] Add trip progress and permission-based live location.
Phase 5 -- Trust and polish
- [ ] Add two-way ratings and reviews.
- [ ] Add support/report issue flow.
- [ ] Add safety information and trip details.
- [ ] Add recurring commute templates.
- [ ] Test edge cases, loading states, errors and empty states.
- [ ] Test the full rider-to-driver journey using two separate
  accounts.
15. Definition of done
Vroom's core workflow is complete when this real-data scenario works:
1. A driver registers, adds vehicle details and posts a ride for a
   future date.
2. The ride is saved in PostgreSQL and appears in matching rider
   searches.
3. A rider searches for the route, selects the ride and requests one or
   more seats.
4. The driver sees the request and accepts or rejects it.
5. The rider receives an in-app notification.
6. After acceptance, the rider completes the payment flow.
7. A successful payment confirms the booking and reserves the seats.
8. Both users see the correct booking in their profiles.
9. The rider and driver can chat and coordinate pickup.
10. Either party can cancel where the cancellation policy allows; the
    other party is notified and payment/refund states are handled
    correctly.
11. The driver can start and complete the ride.
12. Completed rides appear in history and contribute to frequent-route
    statistics.
Test this with separate rider and driver accounts, not by manually
changing database records.
16. Reference products
The following public product pages were used to guide the feature
direction:
- Hopr -- Carpooling app: route matching,
  planned commutes, seat selection, group chat and ride coordination.
- Hopr -- Hyderabad carpooling:
  live ride tracking, timely updates, chat, group chat and daily ride
  planning.
- Hopr FAQ: request/accept/payment sequence,
  cancellation, daily rides and refund guidance.
- Rapido Safety: trip tracking, support,
  insurance information and two-way ratings.
Final product principle: Make the common journey effortless: find a
suitable ride, understand the driver and route, request a seat, get a
quick decision, pay securely, coordinate pickup, track the journey and
cancel transparently when plans change.
