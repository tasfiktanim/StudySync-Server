const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require("firebase-admin");


dotenv.config();

const Stripe = require('stripe');
const stripe = Stripe(process.env.PAYMENT_GATEWAY_KEY);


const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());


const decodedKey = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8');
const serviceAccount = JSON.parse(decodedKey);


admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});



const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.mmruxh1.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
    // Connect the client to the server	(optional starting in v4.7)
    // await client.connect();

    const db = client.db('sessionDB');
    const sessionsCollection = db.collection('sessions');
    const usersCollection = db.collection('users');
    const paymentsCollection = db.collection('payments');
    const notesCollection = db.collection('notes');
    const tutorsCollection = db.collection('tutors');
    const materialsCollection = db.collection('materials');
    const bookingsCollection = db.collection('bookings');
    const bookedCollection = db.collection('booked');

    // custom middlewares
    const verifyFBToken = async (req, res, next) => {
      const authHeader = req.headers.authorization;
      if (!authHeader) {
        return res.status(401).send({ message: 'unauthorized access' })
      }
      const token = authHeader.split(' ')[1];
      if (!token) {
        return res.status(401).send({ message: 'unauthorized access' })
      }

      // verify the token
      try {
        const decoded = await admin.auth().verifyIdToken(token);
        req.decoded = decoded;
        next();
      }
      catch (error) {
        return res.status(403).send({ message: 'forbidden access' })
      }
    }


    const verifyAdmin = async (req, res, next) => {
      const email = req.decoded.email;
      const query = { email }
      const user = await usersCollection.findOne(query);
      console.log(user);
      if (!user || user.role !== 'Admin') {
        return res.status(403).send({ message: 'forbidden access' })
      }
      next();
    }

    const verifyTutor = async (req, res, next) => {
      const email = req.decoded.email;
      const query = { email }
      const user = await usersCollection.findOne(query);
      console.log(user);
      if (!user || user.role !== 'Instructor') {
        return res.status(403).send({ message: 'forbidden access' })
      }
      next();
    }


    // ------Admin user---------


    app.get('/admin/users', async (req, res) => {
      try {
        const { search = '', page = 1, limit = 10 } = req.query;
        const skip = (parseInt(page) - 1) * parseInt(limit);

        // Build search query on name and email (case-insensitive)
        const searchRegex = new RegExp(search, 'i');
        const query = {
          $or: [
            { name: searchRegex },
            { email: searchRegex }
          ],
        };

        // Fetch total count for pagination
        const total = await usersCollection.countDocuments(query);

        // Fetch paginated users sorted by creation date descending
        const users = await usersCollection
          .find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(parseInt(limit))
          .toArray();

        res.send({
          success: true,
          users,
          total,
          page: parseInt(page),
          totalPages: Math.ceil(total / limit),
        });
      } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).send({ success: false, message: 'Failed to fetch users' });
      }
    });


    app.patch('/admin/users/:id/role', verifyFBToken, verifyAdmin, async (req, res) => {
      console.log('BODY:', req.body);
      console.log('PARAMS:', req.params);
      console.log('Decoded user:', req.user);

      const { id } = req.params;
      const { role } = req.body;

      if (!role) {
        return res.status(400).json({ message: "Role is required" });
      }

      try {
        const result = await usersCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { role } }
        );

        if (result.modifiedCount === 0) {
          return res.status(404).json({ message: "User not found or already has that role" });
        }

        res.send(result);
      } catch (error) {
        console.error('Error updating role:', error);
        res.status(500).json({ message: "Internal server error" });
      }
    });


    // Inside users.routes

    // Get user by email

    app.get('/admin/users', async (req, res) => {
      try {
        const search = req.query.search || "";
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        const query = {
          $or: [
            { name: { $regex: search, $options: "i" } },
            { email: { $regex: search, $options: "i" } }
          ]
        };

        const users = await usersCollection
          .find(search ? query : {})
          .skip(skip)
          .limit(limit)
          .toArray();

        const totalUsers = await usersCollection.countDocuments(search ? query : {});
        const totalPages = Math.ceil(totalUsers / limit);

        res.json({ users, totalPages });
      } catch (error) {
        console.error("Failed to fetch users", error);
        res.status(500).json({ message: "Failed to fetch users" });
      }
    });


    app.get('/users/role/:email', async (req, res) => {
      const email = req.params.email;

      try {
        const user = await usersCollection.findOne({
          email: { $regex: new RegExp(`^${email}$`, 'i') },
        });

        if (!user) {
          return res.status(404).send({ role: 'user', message: 'User not found' });
        }

        res.send({ role: user.role });
      } catch (error) {
        console.error('Error fetching user role:', error);
        res.status(500).send({ role: 'user', message: 'Internal server error' });
      }
    });





    // Assumes you already have `app`, `usersCollection`, and necessary middlewares set up

    app.post('/admin/users', async (req, res) => {
      try {
        const { name, email, role = 'User' } = req.body;

        if (!name || !email) {
          return res.status(400).json({ message: 'Name and email are required' });
        }

        const existing = await usersCollection.findOne({ email });
        if (existing) {
          return res.status(409).json({ message: 'User already exists' });
        }

        const newUser = {
          name,
          email,
          role,
          createdAt: new Date(),
        };

        const result = await usersCollection.insertOne(newUser);

        res.status(201).json({
          message: 'User created successfully',
          user: { _id: result.insertedId, ...newUser },
        });
      } catch (error) {
        console.error('Create user error:', error);
        res.status(500).json({ message: 'Server error' });
      }
    });



    app.post('/users', async (req, res) => {
      const email = req.body.email;
      const userExists = await usersCollection.findOne({ email })
      if (userExists) {
        return res.status(200).send({ message: 'User already exists', inserted: false });
      }
      const user = req.body;
      const result = await usersCollection.insertOne(user);
      res.send(result);
    })

    app.get('/users/role/:email', async (req, res) => {
      const email = req.params.email;

      if (!email) {
        return res.status(400).json({ success: false, message: 'Email is required' });
      }

      try {
        // Check tutors collection instead of users
        const tutor = await tutorsCollection.findOne({ email });

        if (!tutor) {
          return res.json({ success: true, role: 'user' });
        }

        res.json({ success: true, role: 'Instructor' });
      } catch (error) {
        console.error('Error fetching role:', error);
        res.status(500).json({ success: false, message: 'Server error' });
      }
    });


    //  sessions api

    app.get('/sessions', async (req, res) => {
      try {
        const sessions = await sessionsCollection.find().toArray();
        res.status(200).json({ success: true, data: sessions });
      } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch sessions" });
      }
    });


    app.get('/sessions/:id', verifyFBToken, async (req, res) => {
      const sessionId = req.params.id;

      try {
        const session = await sessionsCollection.findOne({ _id: new ObjectId(sessionId) });

        if (!session) {
          return res.status(404).send({ message: 'Session not found' });
        }

        res.send(session);
      } catch (error) {
        console.error('Error fetching session:', error);
        res.status(500).send({ message: 'Failed to fetch session' });
      }
    });


    // GET /sessions?email=example@email.com&page=1&limit=6
    app.get('/sessions', async (req, res) => {
      try {
        // const email = req.query.email;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 6;
        const skip = (page - 1) * limit;

        const query = { createdBy: email };

        const total = await sessionsCollection.countDocuments(query);
        const sessions = await sessionsCollection
          .find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .toArray();

        res.status(200).json({
          success: true,
          data: sessions,
          pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
          },
        });
      } catch (err) {
        console.error('Error fetching sessions by email with pagination:', err);
        res.status(500).json({ success: false, message: 'Failed to fetch sessions' });
      }
    });



    app.patch('/sessions/:id', verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const sessionId = req.params.id;
        const updateData = req.body;

        if (updateData.status === 'rejected') {
          if (!updateData.rejectionReason) {
            return res.status(400).send({ success: false, message: 'Rejection reason is required.' });
          }

          const { rejectionReason, feedback } = updateData;

          const result = await sessionsCollection.updateOne(
            { _id: new ObjectId(sessionId) },
            {
              $set: {
                status: 'rejected',
                rejectionReason,
                feedback: feedback || '',
              },
            }
          );

          if (result.matchedCount === 0) {
            return res.status(404).send({ success: false, message: 'Session not found' });
          }

          return res.send({ success: true, message: 'Session rejected successfully' });
        }

        const result = await sessionsCollection.updateOne(
          { _id: new ObjectId(sessionId) },
          { $set: updateData }
        );

        if (result.matchedCount === 0) {
          return res.status(404).send({ success: false, message: 'Session not found' });
        }

        res.send({ success: true, message: 'Session updated successfully' });
      } catch (error) {
        console.error('PATCH /sessions/:id error:', error);
        res.status(500).send({ success: false, message: 'Server error' });
      }
    });



    app.delete('/sessions/:id', verifyFBToken, verifyAdmin, async (req, res) => {
      try {
        const sessionId = req.params.id;

        const result = await sessionsCollection.deleteOne({ _id: new ObjectId(sessionId) });

        if (result.deletedCount > 0) {
          res.send({ success: true, message: 'Session deleted successfully' });
        } else {
          res.status(404).send({ success: false, message: 'Session not found' });
        }
      } catch (error) {
        console.error('DELETE /sessions/:id error:', error);
        res.status(500).send({ success: false, message: 'Server error' });
      }
    });



    app.post('/sessions', verifyFBToken, async (req, res) => {
      try {
        const session = req.body;
        session.createdBy = req.decoded.email;
        session.createdAt = new Date();

        const result = await sessionsCollection.insertOne(session);
        res.status(201).send({ success: true, insertedId: result.insertedId });
      } catch (error) {
        console.error('POST /sessions error:', error);
        res.status(500).send({ success: false, message: 'Failed to create session' });
      }
    });


    // -----------book session-------------


    app.get('/bookedSessions', verifyFBToken, async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) return res.status(400).json({ error: 'Email query parameter required' });

        // Auth check
        if (req.decoded.email !== email) {
          return res.status(403).json({ error: 'Forbidden access' });
        }

        // Get all bookings by the user
        const bookings = await bookingsCollection.find({
          $or: [
            { email },
            { userEmail: email },
          ]
        }).toArray();

        // Enrich bookings with session details
        const enriched = await Promise.all(
          bookings.map(async (booking) => {
            const session = await sessionsCollection.findOne({ _id: new ObjectId(booking.sessionId) });
            return {
              ...booking,
              ...session,
            };
          })
        );

        return res.json(enriched);
      } catch (error) {
        console.error('Error fetching booked sessions:', error);
        return res.status(500).json({ error: 'Internal server error' });
      }
    });



    // 2. GET specific booked session by booking ID
    app.get('/booked/:id', verifyFBToken, async (req, res) => {
      const { id } = req.params;

      try {
        // Validate MongoDB ObjectId format
        if (!ObjectId.isValid(id)) {
          return res.status(400).json({ message: 'Invalid ID format' });
        }

        // Find booking by its own _id, not sessionId
        const booking = await bookingsCollection.findOne({ sessionId: id });

        if (!booking) {
          return res.status(404).json({ message: 'Booking not found' });
        }

        // Check if the current user is the owner of the booking
        if (req.decoded.email !== booking.userEmail) {
          return res.status(403).json({ message: 'Unauthorized access to this booking' });
        }

        // Get the session associated with this booking
        const session = await sessionsCollection.findOne({ _id: new ObjectId(booking.sessionId) });

        if (!session) {
          return res.status(404).json({ message: 'Session not found' });
        }

        // Merge and return combined info
        const enriched = {
          ...booking,
          sessionDetails: session,
        };

        res.json(enriched);
      } catch (error) {
        console.error('Error fetching booked session details:', error);
        res.status(500).json({ message: 'Server error' });
      }
    });



    // Students Api

    // Get notes by user email (with token verification)
    app.get('/notes', verifyFBToken, async (req, res) => {
      try {
        const email = req.query.email;
        if (!email) {
          return res.status(400).json({ success: false, message: 'Email query parameter is required' });
        }
        // Ensure requester email matches query email
        if (req.decoded.email !== email) {
          return res.status(403).json({ success: false, message: 'Forbidden access' });
        }

        const notes = await notesCollection.find({ email }).sort({ createdAt: -1 }).toArray();
        res.json(notes);
      } catch (error) {
        console.error('GET /notes error:', error);
        res.status(500).json({ success: false, message: 'Failed to fetch notes' });
      }
    });

    // Create a new note
    app.post('/notes', verifyFBToken, async (req, res) => {
      try {
        const note = req.body;

        if (req.decoded.email !== note.email) {
          return res.status(403).json({ success: false, message: 'Forbidden access' });
        }

        note.createdAt = new Date();

        const result = await notesCollection.insertOne(note);
        res.status(201).json({ insertedId: result.insertedId });
      } catch (error) {
        console.error('POST /notes error:', error);
        res.status(500).json({ success: false, message: 'Failed to create note' });
      }
    });

    // Update a note by ID
    app.put('/notes/:id', verifyFBToken, async (req, res) => {
      try {
        const noteId = req.params.id;
        const updateData = req.body;

        // Optional: you can verify ownership here by checking email ownership first
        // e.g. fetch note and check note.email === req.decoded.email

        const existingNote = await notesCollection.findOne({ _id: new ObjectId(noteId) });
        if (!existingNote) {
          return res.status(404).json({ success: false, message: 'Note not found' });
        }
        if (existingNote.email !== req.decoded.email) {
          return res.status(403).json({ success: false, message: 'Forbidden access' });
        }

        const result = await notesCollection.updateOne(
          { _id: new ObjectId(noteId) },
          { $set: updateData }
        );

        if (result.modifiedCount > 0) {
          res.json({ success: true, message: 'Note updated successfully' });
        } else {
          res.status(400).json({ success: false, message: 'Note not updated' });
        }
      } catch (error) {
        console.error('PUT /notes/:id error:', error);
        res.status(500).json({ success: false, message: 'Failed to update note' });
      }
    });

    // Delete a note by ID
    app.delete('/notes/:id', verifyFBToken, async (req, res) => {
      try {
        const noteId = req.params.id;

        const existingNote = await notesCollection.findOne({ _id: new ObjectId(noteId) });
        if (!existingNote) {
          return res.status(404).json({ success: false, message: 'Note not found' });
        }
        if (existingNote.email !== req.decoded.email) {
          return res.status(403).json({ success: false, message: 'Forbidden access' });
        }

        const result = await notesCollection.deleteOne({ _id: new ObjectId(noteId) });
        if (result.deletedCount > 0) {
          res.json({ success: true, message: 'Note deleted successfully' });
        } else {
          res.status(400).json({ success: false, message: 'Note not deleted' });
        }
      } catch (error) {
        console.error('DELETE /notes/:id error:', error);
        res.status(500).json({ success: false, message: 'Failed to delete note' });
      }
    });




    app.get('/materials', verifyFBToken, async (req, res) => {
      const sessionId = req.query.sessionId;
      const userEmail = req.decoded.email;


      if (!sessionId) {
        return res.status(400).json({ message: 'Session ID is required' });
      }

      try {
        // Verify user booked this session
        const booking = await bookingsCollection.findOne({
          userEmail,
          sessionId: sessionId,
        });

        if (!booking) {
          return res.status(403).json({ message: 'Forbidden: You have not booked this session' });
        }

        // Get materials for this session
        const materials = await materialsCollection
          .find({ sessionId })
          .toArray();

        res.json(materials);
      } catch (err) {
        console.error('Error fetching materials:', err);
        res.status(500).json({ message: 'Server error fetching materials' });
      }
    });




    //----------------- tutors api-------------------

    app.get('/tutors', async (req, res) => {
      try {
        const tutors = await tutorsCollection.find().toArray();
        res.send(tutors);
      } catch (error) {
        console.error('Error fetching tutors:', error);
        res.status(500).json({ message: 'Failed to fetch tutors' });
      }
    });


    app.post("/tutors", async (req, res) => {
      try {
        const tutor = req.body;
        const result = await tutorsCollection.insertOne(tutor);
        res.status(201).send(result);
      } catch (error) {
        console.error("Error adding tutor:", error);
        res.status(500).json({ message: "Failed to add tutor" });
      }
    });


    app.patch('/tutors/:id/status', async (req, res) => {
      const { id } = req.params;
      const { status, email } = req.body;

      if (!['approved', 'cancelled', 'active'].includes(status)) {
        return res.status(400).send({ error: "Invalid status value" });
      }

      try {
        const result = await tutorsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: { status } }
        );

        let roleResult = null;

        if (status === 'active' && email) {
          const roleUpdate = await usersCollection.updateOne(
            { email },
            { $set: { role: 'Instructor' } }
          );
          console.log('User role updated:', roleUpdate.modifiedCount);
          roleResult = roleUpdate;
        }

        res.send({
          success: true,
          tutorUpdate: result,
          roleUpdate: roleResult,
        });
      } catch (err) {
        console.error('Error updating status:', err);
        res.status(500).send({ error: "Server error" });
      }
    });




    // DELETE /tutors/:id → Delete tutor permanently
    app.delete('/tutors/:id', async (req, res) => {
      const id = req.params.id;

      try {
        const result = await tutorsCollection.deleteOne({ _id: new ObjectId(id) });

        if (result.deletedCount === 1) {
          res.send({ success: true, message: "Tutor deleted successfully" });
        } else {
          res.status(404).send({ success: false, message: "Tutor not found" });
        }
      } catch (error) {
        console.error("Error deleting tutor:", error);
        res.status(500).send({ success: false, message: "Internal server error" });
      }
    });


    // GET /tutors/active?search=...
    app.get('/tutors/active', verifyFBToken, async (req, res) => {
      const { search, page = 1, limit = 6 } = req.query;

      const query = {
        status: "active",
        $or: [
          { name: { $regex: search || "", $options: "i" } },
          { email: { $regex: search || "", $options: "i" } }
        ]
      };

      const skip = (parseInt(page) - 1) * parseInt(limit);

      const total = await tutorsCollection.countDocuments(query);
      const tutors = await tutorsCollection
        .find(query)
        .skip(skip)
        .limit(parseInt(limit))
        .toArray();

      res.send({ total, tutors });
    });


    // PATCH /tutors/:id - update tutor (for deactivate, update status)
    app.patch('/tutors/:id', async (req, res) => {
      const { id } = req.params;
      const updatedFields = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).send({ message: "Invalid tutor ID" });
      }

      try {
        const result = await tutorsCollection.updateOne(
          { _id: new ObjectId(id) },
          { $set: updatedFields }
        );

        if (result.matchedCount === 0) {
          return res.status(404).send({ message: "Tutor not found" });
        }

        res.send(result);
      } catch (error) {
        console.error(error);
        res.status(500).send({ message: "Failed to update tutor" });
      }
    });


    // ---------Upload session------------


    // POST upload material by tutor
    app.post('/materials', verifyFBToken, async (req, res) => {
      try {
        const { title, tutorEmail, image, link } = req.body;

        if (!title || !tutorEmail || !image || !link) {
          return res.status(400).json({ message: 'Missing required fields' });
        }

        // Verify tutorEmail matches authenticated user
        if (req.decoded.email !== tutorEmail) {
          return res.status(403).json({ message: 'Forbidden: tutorEmail mismatch' });
        }

        const material = {
          title,
          tutorEmail,
          image,
          link,
          createdAt: new Date(),
        };

        const result = await materialsCollection.insertOne(material);
        res.status(201).json({ message: 'Material uploaded', id: result.insertedId });
      } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({ message: 'Internal server error' });
      }
    });



    // _________view sessions__________

    // GET /materials?tutorEmail=email@example.com
    app.get('/materialsid', verifyFBToken, async (req, res) => {
      try {
        console.log('Decoded User:', req.decoded);
        console.log('Query Param:', req.query);

        const { tutorEmail } = req.query;

        // Defensive check
        if (!req.decoded?.email) {
          console.log('Missing decoded email');
          return res.status(401).send({ message: 'Unauthorized - missing decoded email' });
        }

        // Check for tutorEmail query
        if (!tutorEmail) {
          console.log('Missing tutorEmail query');
          return res.status(400).send({ message: 'Bad Request - missing tutorEmail' });
        }

        // Email mismatch
        if (req.decoded.email !== tutorEmail) {
          console.log('Email mismatch: token email =', req.decoded.email, ', query =', tutorEmail);
          return res.status(403).send({ message: 'Forbidden - email mismatch' });
        }

        // DB query
        const query = { tutorEmail };
        const result = await materialsCollection.find(query).toArray();
        res.send(result);
      } catch (error) {
        console.error('Server error:', error);
        res.status(500).send({ message: 'Internal Server Error' });
      }
    });


    app.patch('/materials/:id', verifyFBToken, async (req, res) => {
      const materialId = req.params.id;
      const updateData = req.body;

      try {
        const result = await materialsCollection.updateOne(
          { _id: new ObjectId(materialId) },
          { $set: updateData }
        );

        if (result.matchedCount === 0) {
          return res.status(404).json({ success: false, message: 'Material not found' });
        }

        res.json({ success: true, message: 'Material updated successfully' });
      } catch (error) {
        console.error('PATCH /materials/:id error:', error);
        res.status(500).json({ success: false, message: 'Server error during update' });
      }
    });


    app.delete('/materials/:id', verifyFBToken, async (req, res) => {
      const materialId = req.params.id;

      try {
        const result = await materialsCollection.deleteOne({ _id: new ObjectId(materialId) });

        if (result.deletedCount === 0) {
          return res.status(404).json({ success: false, message: 'Material not found' });
        }

        res.json({ success: true, message: 'Material deleted successfully' });
      } catch (error) {
        console.error('DELETE /materials/:id error:', error);
        res.status(500).json({ success: false, message: 'Server error during deletion' });
      }
    });




    // --------------------payment---------------------


    app.get('/paymentsid', async (req, res) => {

      try {
        const payments = await paymentsCollection
          .find()
          .sort({ paid_at: -1 }) // newest first
          .toArray();

        res.json(payments);
      } catch (err) {
        console.error('Failed to fetch payment history:', err);
        res.status(500).json({ message: 'Internal server error' });
      }
    });

    app.get('/payments/check', async (req, res) => {
      const { email, sessionId } = req.query;

      if (!email || !sessionId) {
        return res.status(400).send({ error: 'Missing email or sessionId' });
      }

      try {
        const existingPayment = await paymentsCollection.findOne({ sessionId, email });
        res.send({ hasPaid: !!existingPayment });
      } catch (err) {
        console.error('Payment check failed:', err);
        res.status(500).send({ error: 'Failed to check payment status' });
      }
    });



    // POST: Record payment and update status


    app.post('/payments', async (req, res) => {
      try {
        const payment = {
          ...req.body
        };
        console.log(req.body);
        const result = await paymentsCollection.insertOne(payment);
        const newData = await bookingsCollection.insertOne(payment);
        res.send({ insertedId: result.insertedId });
      } catch (err) {
        console.error('Payment insert error:', err);
        res.status(500).send({ error: 'Failed to record payment' });
      }
    });


    app.post('/paymentsid', async (req, res) => {
      try {
        const {
          sessionId,
          email,
          amount,
          paymentMethod,
          transactionId,
          sessionTitle,
          paid_at,
          paid_at_string,
        } = req.body;

        if (!sessionId || !email || !amount || !paymentMethod || !transactionId) {
          return res.status(400).send({ message: 'Missing required payment fields' });
        }

        const objectId = new ObjectId(sessionId);

        // 1. Update session payment status
        const updateResult = await sessionsCollection.updateOne(
          { _id: objectId },
          { $set: { payment_status: 'paid' } }
        );

        if (updateResult.modifiedCount === 0) {
          return res.status(404).send({ message: 'Session not found or already marked as paid' });
        }

        // 2. Insert payment record
        const paymentDoc = {
          sessionId,
          email,
          amount: parseFloat(amount),
          paymentMethod,
          transactionId,
          sessionTitle: sessionTitle || '',
          paid_at: paid_at ? new Date(paid_at) : new Date(),
          paid_at_string: paid_at_string || new Date().toLocaleString(),
        };

        const paymentResult = await paymentsCollection.insertOne(paymentDoc);

        // 3. Insert booking record if not already exists
        const existingBooking = await bookingsCollection.findOne({ sessionId, userEmail: email });

        if (!existingBooking) {
          const sessionInfo = await sessionsCollection.findOne({ _id: objectId });

          if (!sessionInfo) {
            return res.status(404).send({ message: 'Session data not found for booking' });
          }

          const bookingDoc = {
            sessionId,
            userEmail: email,
            bookedAt: new Date(),
            title: sessionInfo.title,
            tutor: sessionInfo.tutor,
            image: sessionInfo.image,
            classStart: sessionInfo.classStart,
            classEnd: sessionInfo.classEnd,
          };

          await bookingsCollection.insertOne(bookingDoc);
        }

        res.status(201).send({
          message: 'Payment successful. Session marked as paid and booking recorded.',
          insertedId: paymentResult.insertedId,
        });
      } catch (error) {
        console.error('Payment processing failed:', error);
        res.status(500).send({ message: 'Internal server error while recording payment' });
      }
    });




    app.post('/create-payment-intent', async (req, res) => {
      const { amountInCents } = req.body;

      if (!Number.isInteger(amountInCents) || amountInCents <= 0) {
        return res.status(400).json({ error: 'Invalid amountInCents' });
      }

      try {
        const paymentIntent = await stripe.paymentIntents.create({
          amount: amountInCents,
          currency: 'usd',
          payment_method_types: ['card'],
        });

        res.json({ clientSecret: paymentIntent.client_secret });
      } catch (error) {
        console.error('Stripe create-payment-intent failed:', error);
        res.status(500).json({ error: error.message });
      }
    });

// Update user profile

app.get('/:email', verifyFBToken, async (req, res) => {
  const email = req.params.email;
  const user = await client.db('studySync').collection('users').findOne({ email });
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json(user);
});

// Update user profile
app.put('/:email', verifyFBToken, async (req, res) => {
  const email = req.params.email;
  const { name, phone, address, photoURL } = req.body;

  const result = await client.db('studySync').collection('users').updateOne(
    { email },
    { $set: { name, phone, address, photoURL } },
    { upsert: true } 
  );

  res.json({ message: 'Profile updated', result });
});



    // Send a ping to confirm a successful connection
    // await client.db("admin").command({ ping: 1 });
    // console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // Ensures that the client will close when you finish/error
    // await client.close();
  }
}
run().catch(console.dir);




app.get('/', (req, res) => {
  res.send('API is running...');
});


app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});